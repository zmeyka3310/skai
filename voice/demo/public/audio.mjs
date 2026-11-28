// Gemini raw speech: mono signed 16-bit little-endian PCM at 24 kHz.
import { sampleRate, speechTimeoutMs } from './speech-limits.mjs';
export async function playPcm(ctx, response, outerSignal, onPlaying, destination = ctx.destination) {
  const signal = AbortSignal.any([outerSignal, AbortSignal.timeout(speechTimeoutMs + 10000)]);
  const reader = response.body.getReader();
  const active = new Set();
  let next = 0, pending = new Uint8Array(), started = false, last;
  const stop = () => {
    void reader.cancel().catch(() => {});
    for (const source of active) source.stop();
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      const bytes = new Uint8Array(pending.length + (value?.length ?? 0));
      bytes.set(pending); if (value) bytes.set(value, pending.length);
      if (!done && bytes.length < 2400) { pending = bytes; continue; }
      if (done && bytes.length % 2) throw new Error('Truncated PCM sample');
      const samples = Math.floor(bytes.length / 2);
      pending = bytes.slice(samples * 2);
      if (samples) {
        const buffer = ctx.createBuffer(1, samples, sampleRate);
        const values = buffer.getChannelData(0), view = new DataView(bytes.buffer);
        for (let i = 0; i < samples; i++) values[i] = view.getInt16(i * 2, true) / 32768;
        const source = ctx.createBufferSource();
        source.buffer = buffer; source.connect(destination);
        active.add(source);
        last = new Promise(resolve => { source.onended = () => { active.delete(source); source.disconnect(); resolve(); }; });
        next = Math.max(ctx.currentTime, next);
        source.start(next); next += buffer.duration;
        if (!started) { started = true; onPlaying(); }
      }
      if (done) break;
    }
    if (!started) throw new Error('Empty PCM audio');
    await last;
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', stop);
    stop(); reader.releaseLock();
  }
}
