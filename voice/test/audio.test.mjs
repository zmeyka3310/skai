import assert from 'node:assert/strict';
import test from 'node:test';
import { playPcm } from '../demo/public/audio.mjs';
import { Detector } from '../demo/public/detector.mjs';
import { turns } from '../demo/public/turns.mjs';
import { isWav, maxWav } from '../wav.mjs';

test('detector ignores silence, a brief bump and DC; retains pre-roll and caps a long utterance', () => {
  const emitted = [];
  const detector = new Detector(48_000, (...args) => emitted.push(args));
  const tone = (volume) => Float32Array.from({ length: 960 }, (_, i) => volume * Math.sin(i * Math.PI / 120));
  const feed = (count, frame) => { for (let i = 0; i < count; i++) detector.process(frame); };
  feed(15, tone(0));
  feed(2, tone(0.15));
  feed(10, new Float32Array(960).fill(0.2));
  assert.deepEqual(emitted, []);
  feed(2, tone(0));
  feed(3, tone(0.003)); // quiet leading sound preserved below the onset threshold
  feed(4, tone(0.045));
  assert.deepEqual(emitted, []);
  feed(1, tone(0.045));
  assert.equal(emitted[0][0], 'speech');
  feed(15, tone(0.045));
  feed(26, tone(0));
  assert.equal(emitted.length, 1);
  feed(1, tone(0));
  assert.equal(emitted[1][0], 'utterance');
  const audio = Buffer.from(emitted[1][1]);
  assert.ok(isWav(audio));
  assert.ok(Math.abs(audio.readInt16LE(44 + 5 * 320 * 2 + 10)) > 1);
  feed(1600, tone(0.045));
  assert.equal(emitted.length, 4);
  assert.equal(emitted[3][1].byteLength, maxWav);
});

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('PCM preserves split samples, waits on underrun, and cancels playback', { timeout: 2000 }, async () => {
  const buffers = [], sources = [];
  const ctx = {
    currentTime: 0,
    createBuffer(channels, length, rate) {
      assert.equal(channels, 1); assert.equal(rate, 24000);
      const data = new Float32Array(length); buffers.push(data);
      return { duration: length / rate, getChannelData: () => data };
    },
    createBufferSource() {
      const source = { connect() {}, start() {}, stop() { this.stopped = true; }, disconnect() {} };
      sources.push(source); return source;
    },
  };
  let feed;
  const response = new Response(new ReadableStream({ start(controller) { feed = controller; } }));
  const abort = new AbortController();
  const states = [];
  const finished = playPcm(ctx, response, abort.signal,
    position => states.push(position().playedMs), () => states.push('waiting'), {});
  feed.enqueue(Uint8Array.of(0));
  const rest = new Uint8Array(4799); rest[0] = 0x80;
  feed.enqueue(rest); await tick();
  assert.equal(buffers[0][0], -1);
  ctx.currentTime = .1; sources[0].onended();
  ctx.currentTime = .8; feed.enqueue(new Uint8Array(4800)); await tick();
  assert.deepEqual(states, [0, 'waiting', 100]);
  ctx.currentTime = 1.5; feed.enqueue(new Uint8Array(4800)); await tick();
  assert.deepEqual(states, [0, 'waiting', 100, 'waiting', 200]);
  sources[1].onended(); // A late callback must not stop the resumed clip.
  assert.deepEqual(states, [0, 'waiting', 100, 'waiting', 200]);
  abort.abort();
  await assert.rejects(finished, { name: 'AbortError' });
  assert.equal(sources[2].stopped, true);
});

test('buffering pauses the speaking state without losing the interruption position', async () => {
  const states = [];
  const marks = [];
  let playing, waiting;
  const flow = turns({
    send: async (text, marked) => { marks.push(marked); return text; },
    play: (id, signal, onPlaying, onWaiting) => {
      playing = onPlaying; waiting = onWaiting;
      return new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    },
    state: value => states.push(value), problem: error => assert.fail(error),
  });
  flow.start(); flow.finish('reply'); await tick();
  waiting(); assert.equal(states.at(-1), 'synthesizing');
  playing(() => ({ playedMs: 650 })); assert.equal(states.at(-1), 'speaking');
  waiting(); assert.equal(states.at(-1), 'buffering');
  playing(() => ({ playedMs: 900 })); assert.equal(states.at(-1), 'speaking');
  waiting(); flow.start(); playing(); assert.equal(states.at(-1), 'recording');
  flow.finish('follow-up'); await tick();
  assert.deepEqual(marks, [false, { replyId: 'reply', playedMs: 900 }]);
  flow.close();
});

test('barge-in cuts playback synchronously and never replays a stale reply', async () => {
  const sent = [];
  const played = [];
  const states = [];
  const errors = [];
  const flow = turns({
    send: async (text, marked) => { sent.push([text, marked]); return `reply-${text}`; },
    play: (id, signal, onPlaying) => {
      played.push([id, signal]);
      onPlaying(() => ({ playedMs: signal.aborted ? 0 : 1340, durationMs: 4200 }));
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
    state: (state) => states.push(state), problem: (...args) => errors.push(args),
  });
  flow.start(); flow.finish('first');
  await tick();
  assert.equal(states.at(-1), 'speaking');
  flow.start();
  assert.equal(played[0][1].aborted, true);
  assert.equal(states.at(-1), 'recording');
  flow.finish('interrupt');
  await tick();
  assert.deepEqual(sent, [['first', false], ['interrupt', { replyId: 'reply-first', playedMs: 1340, durationMs: 4200 }]]);
  assert.deepEqual(played.map(([id]) => id), ['reply-first', 'reply-interrupt']);
  assert.deepEqual(errors, []);
  flow.close();
  assert.equal(played[1][1].aborted, true);
});

test('speech cutoff survives an unclear turn; manual cutoff and synthesis alone do not mark turns', async () => {
  const sent = [];
  const flow = turns({
    send: async (text, marked) => {
      sent.push([text, Boolean(marked)]);
      if (text === 'unclear') throw Object.assign(new Error(), { status: 204 });
      return text;
    },
    play: (reply, signal, onPlaying) => {
      if (reply !== 'synth') onPlaying();
      return new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    }, state() {}, problem(error) { assert.equal(error.status, 204); },
  });
  for (const text of ['first', 'unclear', 'repeat', 'synth', 'follow-up']) {
    if (text === 'synth') flow.cut();
    flow.start(); flow.finish(text); await tick();
  }
  assert.deepEqual(sent, [['first', false], ['unclear', true], ['repeat', true], ['synth', false], ['follow-up', false]]);
  flow.close();
});

test('speech during an in-flight chat send stays sequential and suppresses pre-interruption audio', async () => {
  const pending = [];
  const played = [];
  const flow = turns({
    send: (text) => new Promise((resolve) => pending.push({ text, resolve })),
    play: async (reply) => played.push(reply), state: () => {}, problem: (error) => assert.fail(error),
  });
  flow.start(); flow.finish('first');
  flow.start(); flow.finish('follow-up');
  assert.deepEqual(pending.map(({ text }) => text), ['first']);
  pending[0].resolve('stale');
  await tick();
  assert.deepEqual(pending.map(({ text }) => text), ['first', 'follow-up']);
  assert.deepEqual(played, []);
  pending[1].resolve('latest');
  await tick();
  assert.deepEqual(played, ['latest']);
});

test('a new speech onset invalidates a queued utterance before it can reach middleware', async () => {
  const pending = [];
  const flow = turns({
    send: (text) => new Promise((resolve) => pending.push({ text, resolve })),
    play: async () => {}, state: () => {}, problem: (error) => assert.fail(error),
  });
  flow.start(); flow.finish('A');
  flow.start(); flow.finish('B');
  flow.start();
  pending[0].resolve('old');
  await tick();
  assert.deepEqual(pending.map(({ text }) => text), ['A']);
  flow.finish('C');
  assert.deepEqual(pending.map(({ text }) => text), ['A', 'C']);
  pending[1].resolve('new');
  flow.close();
});
