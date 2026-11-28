import assert from 'node:assert/strict';
import test from 'node:test';
import { Detector } from '../demo/public/detector.mjs';
import { turns } from '../demo/public/turns.mjs';
import { playPcm } from '../demo/public/audio.mjs';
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

test('PCM plays split little-endian samples before EOF; interruption stops scheduled audio', async () => {
  const chunks = [], sources = [];
  let upstream, cancelled = false;
  const response = new Response(new ReadableStream({ start(c) { upstream = c; }, cancel() { cancelled = true; } }));
  const ctx = { currentTime: 1, createBuffer(channels, count, rate) {
    assert.equal(channels, 1); assert.equal(rate, 24000);
    const values = new Float32Array(count); chunks.push(values);
    return { duration: count / rate, getChannelData: () => values };
  }, createBufferSource() {
    const s = { connect() {}, disconnect() {}, start(at) { this.at = at; }, stop() { this.stopped = true; this.onended(); } };
    sources.push(s); return s;
  } };
  const cut = new AbortController(), playing = Promise.withResolvers();
  const result = playPcm(ctx, response, cut.signal, playing.resolve);
  upstream.enqueue(Uint8Array.of(0));
  const rest = new Uint8Array(2400); rest[0] = 128; rest[2399] = 255;
  upstream.enqueue(rest); await playing.promise;
  assert.equal(chunks[0][0], -1);
  const next = new Uint8Array(2399); next[0] = 127;
  upstream.enqueue(next); await tick();
  assert.equal(chunks[1][0], 32767 / 32768);
  assert.equal(sources[1].at, 1.05);
  cut.abort(); await assert.rejects(result, { name: 'AbortError' });
  assert.ok(cancelled && sources.every(s => s.stopped));
});

test('barge-in cuts playback synchronously and never replays a stale reply', async () => {
  const sent = [];
  const played = [];
  const states = [];
  const errors = [];
  const flow = turns({
    send: async (text) => { sent.push(text); return `reply-${text}`; },
    play: (id, signal, onPlaying) => {
      played.push([id, signal]);
      onPlaying();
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
  assert.deepEqual(sent, ['first', 'interrupt']);
  assert.deepEqual(played.map(([id]) => id), ['reply-first', 'reply-interrupt']);
  assert.deepEqual(errors, []);
  flow.close();
  assert.equal(played[1][1].aborted, true);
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
