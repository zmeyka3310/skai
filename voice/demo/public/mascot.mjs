const poses = {
  idle: 'mascot.json',
  quiet: 'mascot-quiet.json',
  think: 'mascot-think.json',
};

export function mascot(root, onVisible, {
  player = globalThis.lottie,
  reduced = matchMedia('(prefers-reduced-motion: reduce)'),
  page = document,
} = {}) {
  if (!player) return { state() {} };
  const clips = new Map();
  let wanted = 'idle';
  let active;

  function update() {
    const next = [clips.get(wanted), clips.get('idle'), clips.get('quiet')].find(clip => clip?.ready);
    if (active !== next) {
      if (active) {
        active.animation.goToAndStop(0, true);
        active.container.hidden = true;
      }
      active = next;
      if (active) active.container.hidden = false;
    }
    const visible = Boolean(active);
    if (root.hidden === visible) {
      root.hidden = !visible;
      root.parentElement.classList.toggle('has-mascot', visible);
      onVisible(visible);
    }
    if (!active) return;
    if (reduced.matches || wanted === 'quiet') active.animation.goToAndStop(0, true);
    else if (page.hidden || active !== clips.get(wanted)) active.animation.pause();
    else active.animation.play();
  }

  for (const [name, file] of Object.entries(poses)) {
    const container = root.querySelector(`[data-pose="${name}"]`);
    let animation;
    try {
      animation = player.loadAnimation({
        container, renderer: 'svg', loop: true, autoplay: false,
        path: new URL(file, import.meta.url).href,
        rendererSettings: { preserveAspectRatio: 'xMidYMid meet' },
      });
    } catch { continue; }
    const clip = { container, animation, ready: false };
    clips.set(name, clip);
    animation.addEventListener('DOMLoaded', () => {
      if (clips.get(name) !== clip) return;
      clip.ready = true;
      update();
    });
    const failed = () => {
      if (clips.get(name) !== clip) return;
      clips.delete(name);
      // Lottie may emit an error while it is rendering a frame. Wait for that
      // stack to unwind before updating the visible clip or destroying it.
      queueMicrotask(() => { update(); animation.destroy(); });
    };
    animation.addEventListener('data_failed', failed);
    animation.addEventListener('error', failed);
  }

  reduced.addEventListener('change', update);
  page.addEventListener('visibilitychange', update);
  return {
    state(state) {
      wanted = state === 'idle' ? 'idle' :
        ['thinking', 'synthesizing', 'buffering'].includes(state) ? 'think' : 'quiet';
      update();
    },
  };
}
