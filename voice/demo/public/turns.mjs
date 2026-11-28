// Maintain one send at a time. An epoch invalidates playback even when the
// interruption starts before middleware returns or before TTS sends any bytes.
export function turns({ send, play, state, problem }) {
  let epoch = 0;
  let busy = false;
  let capturing = false;
  let queued;
  let player;
  let audible = false;
  let speechInterrupted = false;
  let closed = false;

  function interrupt() {
    epoch++;
    player?.abort();
    player = undefined;
    audible = false;
  }

  async function drain() {
    if (closed || busy || capturing || !queued) return;
    const current = queued;
    queued = undefined;
    busy = true;
    state(capturing ? 'recording' : 'thinking');
    let reply;
    try {
      reply = await send(current.audio, speechInterrupted);
      speechInterrupted = false;
    } catch (error) {
      if (!closed && current.epoch === epoch) problem(error, 'send');
    } finally {
      busy = false;
    }
    if (closed) return;
    if (queued) return drain();
    if (!reply || current.epoch !== epoch || capturing) {
      state(capturing ? 'recording' : 'listening');
      return;
    }

    const own = new AbortController();
    player = own;
    state('synthesizing');
    try {
      await play(reply, own.signal, (position) => {
        if (!own.signal.aborted) {
          audible = () => ({ replyId: reply, ...position?.() });
          state('speaking');
        }
      }, () => {
        if (!own.signal.aborted && audible) state('buffering');
      });
    } catch (error) {
      if (!own.signal.aborted) problem(error, 'play');
    } finally {
      if (player === own) {
        player = undefined;
        audible = false;
        state('listening');
      }
    }
  }

  return {
    start() {
      if (closed) return;
      if (audible) speechInterrupted = audible();
      capturing = true;
      queued = undefined;
      interrupt();
      state('recording');
    },
    finish(audio) {
      if (closed || !capturing) return;
      capturing = false;
      queued = { audio, epoch };
      if (busy) state('thinking');
      void drain();
    },
    cut() {
      if (closed || !player) return;
      interrupt();
      state('listening');
    },
    mute() {
      if (!capturing) return;
      capturing = false;
      state(busy ? 'thinking' : 'listening');
    },
    close() {
      closed = true;
      queued = undefined;
      interrupt();
    },
  };
}
