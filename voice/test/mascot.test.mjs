import assert from 'node:assert/strict';
import test from 'node:test';
import { mascot } from '../demo/public/mascot.mjs';

function fixture() {
  const clips = new Map();
  const poses = new Map();
  const player = { loadAnimation({ container, path, autoplay }) {
    assert.equal(autoplay, false);
    assert.match(path, /\/mascot(?:-quiet|-think)?\.json$/);
    const clip = Object.assign(new EventTarget(), {
      play() { this.mode = 'play'; },
      pause() { this.mode = 'pause'; },
      goToAndStop(frame, isFrame) { assert.equal(frame, 0); assert.equal(isFrame, true); this.mode = 'still'; },
      destroy() { this.mode = 'destroyed'; },
    });
    clips.set(container.name, clip);
    return clip;
  } };
  const visibility = [];
  const root = {
    hidden: true,
    parentElement: { classList: { toggle(name, visible) { assert.equal(name, 'has-mascot'); visibility.push(visible); } } },
    querySelector(selector) {
      const [, name] = selector.match(/"(\w+)"/);
      const pose = { name, hidden: true };
      poses.set(name, pose);
      return pose;
    },
  };
  const reduced = Object.assign(new EventTarget(), { matches: false });
  const page = Object.assign(new EventTarget(), { hidden: false });
  const actor = mascot(root, { player, reduced, page });
  const signal = (name, event = 'DOMLoaded') => clips.get(name).dispatchEvent(new Event(event));
  const shown = () => [...poses.values()].find(pose => !pose.hidden)?.name;
  return { root, reduced, page, actor, clips, visibility, signal, shown };
}

test('mascot follows call states even when clips load out of order', () => {
  const { actor, clips, shown, signal, visibility } = fixture();
  actor.state('thinking');
  signal('idle');
  assert.equal(shown(), 'idle');
  assert.equal(clips.get('idle').mode, 'pause');
  signal('think');
  assert.equal(shown(), 'think');
  assert.equal(clips.get('think').mode, 'play');
  signal('quiet');
  actor.state('synthesizing');
  assert.equal(shown(), 'think');
  actor.state('buffering');
  assert.equal(shown(), 'think');
  for (const state of ['speaking', 'recording', 'listening', 'connecting']) {
    actor.state(state);
    assert.equal(shown(), 'quiet');
    assert.equal(clips.get('quiet').mode, 'still');
  }
  assert.equal(clips.get('think').mode, 'still');
  actor.state('idle');
  assert.equal(shown(), 'idle');
  assert.equal(clips.get('idle').mode, 'play');
  assert.deepEqual(visibility, [true]);
});

test('mascot honors reduced motion and falls back after asset or render failure', async () => {
  const { actor, clips, signal, reduced, page, root, shown, visibility } = fixture();
  actor.state('thinking');
  signal('think');
  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  assert.equal(clips.get('think').mode, 'pause');
  reduced.matches = true;
  reduced.dispatchEvent(new Event('change'));
  assert.equal(clips.get('think').mode, 'still');
  signal('think', 'data_failed');
  await Promise.resolve();
  assert.equal(root.hidden, true);
  signal('idle', 'error');
  signal('idle'); // An initialization error may be followed by DOMLoaded.
  await Promise.resolve();
  assert.equal(root.hidden, true);
  signal('quiet');
  assert.equal(shown(), 'quiet');
  assert.equal(clips.get('quiet').mode, 'still');
  assert.deepEqual(visibility, [true, false, true]);
});
