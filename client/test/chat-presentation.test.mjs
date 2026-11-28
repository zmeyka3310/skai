import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderAssistantMarkdown } from '../src/markdown.js';
import { readRouterModel, routerModelLimit, saveRouterModel } from '../src/router-model.js';

test('assistant Markdown formats lists and emphasis without HTML, links or images', () => {
  const html = renderAssistantMarkdown('**Steps**\n\n1. Restart\n2. Check `WAN`\n\n<img src=x onerror=alert(1)>\n[unsafe](javascript:alert(1)) ![remote](https://example.invalid/image) <https://example.invalid/>');
  assert.match(html, /<strong>Steps<\/strong>/);
  assert.match(html, /<ol>\s*<li>Restart<\/li>/);
  assert.match(html, /<code>WAN<\/code>/);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<(?:img|a|script)\b/);
});

test('router model is bounded, reloadable, clearable, and optional when storage fails', (t) => {
  const storage = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => previous ? Object.defineProperty(globalThis, 'localStorage', previous) : Reflect.deleteProperty(globalThis, 'localStorage'));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key),
  } });
  assert.equal(saveRouterModel('  Archer C6  '), true);
  assert.equal(readRouterModel(), 'Archer C6');
  for (const invalid of ['x'.repeat(routerModelLimit + 1), 'example@example.invalid', '+7 (000) 000-00-00', 'Archer C6 password: example']) {
    assert.equal(saveRouterModel(invalid), false);
    assert.equal(readRouterModel(), 'Archer C6');
  }
  assert.equal(saveRouterModel(''), true);
  assert.equal(storage.size, 0);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('blocked'); } });
  assert.equal(saveRouterModel('Archer C6'), false);
  assert.equal(readRouterModel(), '');
});
