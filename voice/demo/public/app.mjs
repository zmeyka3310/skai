import { playMp3, waitCue } from './audio.mjs';
import { turns } from './turns.mjs';
import { visual } from './visual.mjs';
import { mascot } from './mascot.mjs';

const demoUrl = (path) => new URL(path, import.meta.url);
const $ = (id) => document.getElementById(id);
const labels = {
  idle: 'Готов к звонку', connecting: 'Подключаемся…', listening: 'Скай слушает',
  recording: 'Говорите', thinking: 'Скай думает…', synthesizing: 'Готовим ответ…', speaking: 'Скай говорит',
  buffering: 'Загружаем ответ…',
};
let current;
const scene = visual($('field'));
const cloud = mascot($('mascot'), scene.mascot);
const hints = {
  idle: $('hint').textContent, connecting: 'Разрешите доступ к микрофону, чтобы начать.',
  listening: 'Задайте вопрос о домашнем интернете.', recording: 'Сделайте паузу, когда закончите.',
  thinking: 'Можно дополнить вопрос, пока Скай думает.', synthesizing: 'Скоро прозвучит ответ.',
  speaking: 'Чтобы перебить Ская, просто начните говорить.',
  buffering: 'Подождите немного.',
};

function muteLabel(muted) {
  $('mute').title = muted ? 'Включить микрофон' : 'Выключить микрофон';
  $('mute').setAttribute('aria-label', 'Выключить микрофон');
}

function show(call, state) {
  if (call && current !== call) return;
  if (state !== 'thinking') call?.waitCue?.stop();
  if (call) call.state = state;
  $('card').dataset.state = state;
  $('card').dataset.muted = String(Boolean(call?.muted));
  scene.state(state);
  cloud.state(state);
  $('hint').textContent = state === 'listening' && call?.muted ? 'Включите микрофон, чтобы продолжить.' : hints[state];
  $('status').textContent = state === 'listening' && call?.muted ? 'Микрофон выключен' : labels[state];
  $('start').hidden = state !== 'idle';
  $('controls').hidden = state === 'idle';
  $('mute').disabled = !call?.id;
  $('cut').disabled = !['speaking', 'synthesizing', 'buffering'].includes(state);
}

function notice(text = '') { $('notice').textContent = text; }

function cue(ctx) {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  const time = ctx.currentTime;
  oscillator.frequency.value = 540;
  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(0.06, time + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.07);
  oscillator.connect(gain).connect(ctx.destination);
  oscillator.start(time);
  oscillator.stop(time + 0.08);
}

const goodbye = (id) => {
  if (id) void fetch(demoUrl('api/call'), { method: 'DELETE', headers: { 'X-Call-Id': id }, keepalive: true }).catch(() => {});
};

function hangup() {
  const call = current;
  if (!call) return;
  current = undefined;
  clearTimeout(call.expiryTimer);
  clearInterval(call.clockTimer);
  $('clock').hidden = true;
  scene.detach();
  call.turns?.close();
  call.controller.abort();
  call.stream?.getTracks().forEach((track) => track.stop());
  if (call.ctx) void call.ctx.close().catch(() => {});
  goodbye(call.id);
  $('mute').setAttribute('aria-pressed', 'false');
  muteLabel(false);
  show(undefined, 'idle');
}

function httpError(status) { return Object.assign(new Error('Request failed'), { status }); }

function problem(call, error, stage) {
  if (current !== call) return;
  switch (error.status) {
    case 204: return notice('Не удалось расслышать. Повторите, пожалуйста.');
    case 422: return notice('Скай помогает с домашним интернетом. Задайте вопрос о подключении или поддержке.');
    case 504: return notice('Ответ не пришёл вовремя. Предыдущее сообщение могло уже быть обработано.');
    case 429: return notice('Достигнут лимит демо. Попробуйте позже.');
    case 401:
    case 404:
      hangup();
      return notice('Звонок завершён. Начните новый звонок.');
    case 410:
      hangup();
      return notice('Скай не подтвердил предыдущий ход. Начните новый звонок.');
    default:
      return notice(stage === 'play' ? 'Не удалось воспроизвести ответ.' : 'Скай сейчас недоступен. Попробуйте ещё раз позже.');
  }
}

async function start() {
  if (current) return;
  notice();
  const call = { controller: new AbortController(), muted: false };
  current = call;
  show(call, 'connecting');
  try {
    call.ctx = new AudioContext({ latencyHint: 'interactive' });
    await call.ctx.resume();
    if (current !== call) return;
    call.waitCue = waitCue(call.ctx, call.controller.signal);
    const stream = await navigator.mediaDevices.getUserMedia({ audio: {
      channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false,
    } });
    if (current !== call) return stream.getTracks().forEach((track) => track.stop());
    call.stream = stream;
    stream.getAudioTracks().forEach((track) => track.addEventListener('ended', () => {
      if (current === call) {
        hangup();
        notice('Микрофон отключён. Подключите его и начните звонок заново.');
      }
    }));
    await call.ctx.audioWorklet.addModule(demoUrl('capture.mjs'));
    if (current !== call) return;
    const capture = call.capture = new AudioWorkletNode(call.ctx, 'skai-capture', { outputChannelCount: [1] });
    const muteOutput = call.ctx.createGain();
    muteOutput.gain.value = 0;
    const source = call.ctx.createMediaStreamSource(stream);
    source.connect(capture).connect(muteOutput).connect(call.ctx.destination);
    // Media elements can be bound to only one AudioContext in their lifetime.
    call.audio = new Audio();
    scene.attach(call.ctx, source, call.audio);
    const opened = await fetch(demoUrl('api/call'), { method: 'POST', signal: call.controller.signal });
    if (!opened.ok) throw httpError(opened.status);
    const { callId, expiresAt } = await opened.json();
    if (current !== call) return goodbye(callId);
    call.id = callId;
    const since = performance.now();
    const clock = $('clock');
    clock.textContent = '00:00';
    clock.hidden = false;
    call.clockTimer = setInterval(() => {
      const seconds = Math.floor((performance.now() - since) / 1000);
      clock.textContent = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
    }, 1000);
    call.expiryTimer = setTimeout(() => {
      if (current !== call) return;
      hangup();
      notice('Время звонка истекло. Начните новый звонок.');
    }, Math.max(0, expiresAt - Date.now()));
    const api = (path, signal, headers, body) => fetch(demoUrl(path), {
      method: 'POST', headers: { 'X-Call-Id': call.id, ...headers }, body,
      signal: AbortSignal.any([call.controller.signal, signal]),
    });
    call.turns = turns({
      state: (state) => show(call, state), problem: (error, stage) => problem(call, error, stage),
      send: async (audio, interrupted) => {
        call.waitCue.play();
        const headers = { 'Content-Type': 'audio/wav' };
        if (interrupted) {
          headers['X-Speech-Interrupt'] = '1';
          headers['X-Interrupted-Reply'] = interrupted.replyId;
          if (Number.isFinite(interrupted.playedMs)) headers['X-Played-Ms'] = String(interrupted.playedMs);
          if (interrupted.durationMs > 0) headers['X-Duration-Ms'] = String(interrupted.durationMs);
        }
        const response = await api('api/turn', call.controller.signal, headers, audio);
        if (response.status !== 200) throw httpError(response.status);
        return (await response.json()).replyId;
      },
      play: async (replyId, signal, onPlaying, onWaiting) => {
        const response = await api('api/speech', signal, { 'X-Reply-Id': replyId });
        if (!response.ok) throw httpError(response.status);
        await playMp3(call.audio, response, signal, onPlaying, onWaiting);
      },
    });
    capture.port.onmessage = ({ data }) => {
      if (current !== call || call.muted) return;
      if (data.kind === 'speech') { notice(); call.turns.start(); }
      if (data.kind === 'utterance') call.turns.finish(data.audio);
    };
    cue(call.ctx);
    capture.port.postMessage(true);
    show(call, 'listening');
  } catch (error) {
    if (current !== call) return;
    hangup();
    if (error.status) {
      notice(error.status === 429 ? 'Достигнут лимит демо. Попробуйте позже.' : 'Не удалось подключиться к Скаю.');
    } else {
      notice('Микрофон недоступен. Проверьте разрешения браузера и попробуйте снова.');
    }
  }
}

$('start').addEventListener('click', start);
$('hangup').addEventListener('click', () => { hangup(); notice(); });
$('cut').addEventListener('click', () => current?.turns?.cut());
$('mute').addEventListener('click', () => {
  const call = current;
  if (!call?.id) return;
  call.muted = !call.muted;
  call.stream.getAudioTracks().forEach((track) => { track.enabled = !call.muted; });
  call.capture.port.postMessage(!call.muted);
  if (call.muted) call.turns.mute();
  $('mute').setAttribute('aria-pressed', String(call.muted));
  muteLabel(call.muted);
  show(call, call.state);
});
window.addEventListener('keydown', (event) => {
  if (event.code === 'Space' && !event.repeat && !event.target.closest?.('button') && !$('cut').disabled) {
    event.preventDefault();
    current?.turns?.cut();
  }
});
window.addEventListener('pagehide', hangup);
