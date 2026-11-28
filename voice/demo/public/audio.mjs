// The wait cue is a local recording, independent of both the mic and reply analyser.
export function waitCue(ctx, signal) {
  const sample = fetch('/wait.wav', { signal }).then(async (response) => {
    if (response.ok) return ctx.decodeAudioData(await response.arrayBuffer());
  }).catch(() => null);
  let version = 0;
  let active;
  function stop() {
    version++; // Invalidate playback even if the sample is still decoding.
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
      const ticket = version;
      void sample.then((buffer) => {
        if (!buffer || signal.aborted || ticket !== version || ctx.state !== 'running') return;
        const source = ctx.createBufferSource(), gain = ctx.createGain();
        source.buffer = buffer;
        gain.gain.value = .22;
        source.connect(gain).connect(ctx.destination);
        source.onended = () => {
          source.disconnect(); gain.disconnect();
          if (active?.source === source) active = undefined;
        };
        source.start(); // AudioBufferSourceNode is one-shot; loop defaults to false.
        active = { source, gain };
      }).catch(() => {}); // Optional feedback must not interrupt the call.
    },
    stop,
  };
}

function event(target, type, signal, errorTarget = target) {
  return new Promise((resolve, reject) => {
    const clear = () => {
      target.removeEventListener(type, done);
      errorTarget.removeEventListener('error', error);
      signal.removeEventListener('abort', abort);
    };
    const done = () => { clear(); resolve(); };
    const error = () => { clear(); reject(new Error(`Audio ${type} failed`)); };
    const abort = () => { clear(); reject(signal.reason); };
    if (signal.aborted) return abort();
    target.addEventListener(type, done, { once: true });
    errorTarget.addEventListener('error', error, { once: true });
    signal.addEventListener('abort', abort, { once: true });
  });
}

export async function playMp3(audio, response, outerSignal, onPlaying) {
  const cleanup = new AbortController();
  const signal = AbortSignal.any([outerSignal, cleanup.signal, AbortSignal.timeout(120_000)]);
  let url;
  let reader;
  const stop = () => {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    if (reader) void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', stop, { once: true });
  let complete = false;
  const playingEvent = () => onPlaying(() => ({
    playedMs: Math.round(audio.currentTime * 1000),
    durationMs: complete && Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : undefined,
  }));
  audio.addEventListener('playing', playingEvent, { once: true });
  try {
    signal.throwIfAborted();
    if (globalThis.MediaSource?.isTypeSupported('audio/mpeg') && response.body) {
      const media = new MediaSource();
      const opened = event(media, 'sourceopen', signal, audio);
      url = URL.createObjectURL(media);
      audio.src = url;
      await opened;
      const buffer = media.addSourceBuffer('audio/mpeg');
      const finished = event(audio, 'ended', signal);
      // Attach handlers immediately; a short or failed stream can settle while we are still reading.
      void finished.catch(() => {});
      reader = response.body.getReader();
      let playing;
      for (;;) {
        const { value, done } = await reader.read();
        signal.throwIfAborted();
        if (done) break;
        if (!value.length) continue;
        buffer.appendBuffer(value);
        await event(buffer, 'updateend', signal);
        if (!playing && buffer.buffered.length && buffer.buffered.end(0) >= 0.10) {
          playing = audio.play();
          void playing.catch(() => cleanup.abort());
        }
      }
      if (!buffer.buffered.length) throw new Error('Empty audio');
      media.endOfStream();
      complete = true;
      await (playing ?? audio.play());
      await finished;
    } else {
      const blob = await response.blob();
      signal.throwIfAborted();
      if (!blob.size) throw new Error('Empty audio');
      url = URL.createObjectURL(blob);
      audio.src = url;
      const finished = event(audio, 'ended', signal);
      void finished.catch(() => {});
      complete = true;
      await audio.play();
      await finished;
    }
  } finally {
    audio.removeEventListener('playing', playingEvent);
    if (!signal.aborted) cleanup.abort();
    else if (url) stop();
    signal.removeEventListener('abort', stop);
  }
}
