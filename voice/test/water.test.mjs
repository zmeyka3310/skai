import test from 'node:test';
import assert from 'node:assert/strict';
import { water } from '../demo/public/visual.mjs';

test('a localized disturbance travels beyond its source, then settles without further input', () => {
  const field = water(80, 48);
  field.push(.25, .5, 2);
  const away = () => {
    const slopes = field.slopes();
    let peak = 0;
    for (let y = 1; y < 47; y++) for (let x = 36; x < 54; x++) {
      peak = Math.max(peak, Math.abs(slopes[4 * (80 * y + x)] - 128));
    }
    return peak;
  };
  assert.equal(away(), 0);
  for (let i = 0; i < 38; i++) field.step();
  assert.ok(away() > 2);
  for (let i = 0; i < 900; i++) field.step();
  assert.ok(away() <= 1);
});
