import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measureSiteHeader } from '../src/site-header.js';

const el = (rect) => ({ getBoundingClientRect: () => rect });
const doc = (...rects) => ({ querySelectorAll: () => rects.map(el) });
const win = (width) => ({ innerWidth: width });

test('site header measures the top chrome and ignores a tariff card on a tall phone', () => {
  // Stand measurements at 390×1500: NAV 0–56, sticky nav 56–94, the first tariff
  // card header at 425–485. The old viewport-height rule returned 485 (bug).
  const page = doc(
    { top: 0, bottom: 56, width: 390, height: 56 },
    { top: 56, bottom: 94, width: 390, height: 38 },
    { top: 425, bottom: 485, width: 390, height: 60 },
  );
  assert.equal(measureSiteHeader(page, win(390)), 94);
});

test('site header ignores a tall top block and returns the full screen when nothing matches', () => {
  // Old rule accepted this 260 px block at top 0 (260 <= 0.45·1000, 0 <= 300).
  const page = doc(
    { top: 0, bottom: 260, width: 390, height: 260 },
    { top: 0, bottom: 50, width: 120, height: 50 },
  );
  assert.equal(measureSiteHeader(page, win(390)), 0);
  assert.equal(measureSiteHeader(doc(), win(390)), 0);
});

test('site header keeps a 220 px top bar', () => {
  const page = doc({ top: 0, bottom: 220, width: 390, height: 220 });
  assert.equal(measureSiteHeader(page, win(390)), 220);
});
