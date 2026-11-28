// A short plucked note, synthesized locally and independent of both analysers.
export function waitCue(ctx, signal) {
  const sample = ctx.createBuffer(1, Math.floor(ctx.sampleRate * .55), ctx.sampleRate);
  const data = sample.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    const t = i / ctx.sampleRate;
    data[i] = Math.min(t / .008, 1) * (1 - i / data.length) * (
      Math.sin(2 * Math.PI * 196 * t) * Math.exp(-8 * t) +
      .28 * Math.sin(2 * Math.PI * 510 * t) * Math.exp(-24 * t));
  }
  let active;
  function stop() {
    if (!active) return;
    const { source, gain } = active;
    active = undefined;
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(0, now + .015);
    source.stop(now + .015);
  }
  signal.addEventListener('abort', stop, { once: true });
  return {
    play() {
      stop();
      if (signal.aborted || ctx.state !== 'running') return;
      const source = ctx.createBufferSource(), gain = ctx.createGain();
      source.buffer = sample;
      gain.gain.value = .06;
      source.connect(gain).connect(ctx.destination);
      source.onended = () => {
        source.disconnect(); gain.disconnect();
        if (active?.source === source) active = undefined;
      };
      source.start();
      active = { source, gain };
    },
    stop,
  };
}

export async function playPcm(ctx, response, outerSignal, onPlaying, onWaiting, destination) {
  const signal = AbortSignal.any([outerSignal, AbortSignal.timeout(185_000)]);
  const rate = 24_000;
  const reader = response.body.getReader();
  const active = new Set();
  const { promise: ended, resolve: finish } = Promise.withResolvers();
  let tail = 0, samples = 0, complete = false, playing = false;
  function waiting() {
    if (!playing) return;
    playing = false;
    onWaiting();
  }
  // Pool tiny network chunks and carry a partial sample into the next chunk.
  const batch = new Uint8Array(4800);
  let used = 0;
  const position = () => ({
    playedMs: Math.round(Math.max(0, samples / rate - Math.max(0, tail - ctx.currentTime)) * 1000),
    durationMs: complete ? Math.round(samples / rate * 1000) : undefined,
  });
  const stop = () => {
    void reader.cancel().catch(() => {});
    for (const source of active) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    active.clear();
    finish();
  };
  signal.addEventListener('abort', stop, { once: true });
  function schedule(bytes) {
    const length = bytes.length / 2;
    const audio = ctx.createBuffer(1, length, rate);
    const data = audio.getChannelData(0);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < length; i++) data[i] = view.getInt16(i * 2, true) / 32768;
    const source = ctx.createBufferSource();
    source.buffer = audio;
    source.connect(destination);
    const now = ctx.currentTime;
    if (now > tail) waiting();
    active.add(source);
    source.onended = () => {
      active.delete(source);
      source.disconnect();
      if (!active.size) {
        if (complete) finish();
        else waiting();
      }
    };
    const start = Math.max(now, tail);
    source.start(start);
    tail = start + audio.duration;
    samples += length;
    if (!playing) {
      playing = true;
      onPlaying(position);
    }
  }
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      for (let offset = 0; offset < value.length;) {
        const length = Math.min(value.length - offset, batch.length - used);
        batch.set(value.subarray(offset, offset + length), used);
        offset += length;
        used += length;
        if (used === batch.length) { schedule(batch); used = 0; }
      }
    }
    if (used % 2 || (!used && !samples)) throw new Error('Invalid PCM audio');
    if (used) schedule(batch.subarray(0, used));
    complete = true;
    if (active.size) await ended;
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
    reader.releaseLock();
  }
}
