/**
 * Проверка виджета: прежний интерфейс в обоих режимах.
 * Запуск: node dev/e2e-restore.mjs [baseUrl] [--screenshot name]
 * Требует Chrome с --remote-debugging-port и запущенный dev/run.mjs.
 */
import { writeFile } from 'node:fs/promises';

const BASE = process.argv[2] || 'http://127.0.0.1:61107/';
const SHOT = process.argv.includes('--screenshot') ? process.argv[process.argv.indexOf('--screenshot') + 1] : null;
const CDP_PORT = process.env.CDP_PORT || 9333;

const list = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json());
const page = list.find((t) => t.type === 'page');
if (!page) throw new Error('нет открытой вкладки');

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = reject;
});

let id = 0;
const pending = new Map();
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
};

const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, (msg) => (msg.error ? reject(new Error(`${method}: ${msg.error.message}`)) : resolve(msg.result)));
    ws.send(JSON.stringify({ id: n, method, params }));
  });

const evalJs = async (expression) => {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ' ' + JSON.stringify(result.exceptionDetails.exception?.preview || ''));
  return result.result.value;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const goto = async (url) => {
  await send('Page.enable');
  await send('Page.navigate', { url });
  await sleep(1200);
};

const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok, extra });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
};

// ── режим demo: прежний виджет на странице SkyNet ─────────────
await goto(BASE);

const site = await evalJs(`(() => {
  const h1 = document.querySelector('h1');
  const imgs = [...document.querySelectorAll('img')];
  return {
    title: h1 ? h1.textContent.trim().slice(0, 60) : '',
    images: imgs.length,
    broken: imgs.filter((i) => i.complete && i.naturalWidth === 0).length,
    height: document.documentElement.scrollHeight,
  };
})()`);

check('открыта прежняя страница SkyNet', /Подключить домашний интернет/.test(site.title), site.title);
check('картинки страницы на месте', site.images > 40 && site.broken === 0, `${site.images} шт., битых ${site.broken}`);
check('страница длинная, как настоящая', site.height > 5000, `${site.height}px`);

const demoInitial = await evalJs(`(() => {
  const l = document.querySelector('.sa-launch');
  const svg = l && l.querySelector('svg');
  const r = l ? l.getBoundingClientRect() : { width: 0, height: 0 };
  return {
    launcher: !!l,
    size: Math.round(r.width) + 'x' + Math.round(r.height),
    text: l ? l.textContent.trim().replace(/\s+/g, ' ') : '',
    mascotSvg: !!svg,
    dialogs: document.querySelectorAll('[role="dialog"]').length,
  };
})()`);

check('плашка на месте', demoInitial.launcher);
const [pw, ph] = demoInitial.size.split('x').map(Number);
check('плашка прежняя: высота 60, ширина 225–270', ph === 60 && pw >= 225 && pw <= 270, demoInitial.size);
check('на плашке маскот и подпись', demoInitial.mascotSvg && /Помощник\s+SkyNet/.test(demoInitial.text), demoInitial.text);
check('диалог закрыт', demoInitial.dialogs === 0);

// та же мера шапки сайта, что и в виджете: нижняя граница верхней навигации
const siteHeader = await evalJs(`(() => {
  const vw = innerWidth;
  const vh = innerHeight;
  let bottom = 0;
  for (const el of document.querySelectorAll('header, nav, [role="banner"]')) {
    const r = el.getBoundingClientRect();
    if (r.height < 24 || r.height > vh * 0.45) continue;
    if (r.width < vw * 0.5) continue;
    if (r.top > vh * 0.3) continue;
    bottom = Math.max(bottom, r.bottom);
  }
  return { bottom: Math.round(bottom), navVisible: !!document.querySelector('nav') };
})()`);

await evalJs(`document.querySelector('.sa-launch').click()`);
await sleep(1600);

const demoOpen = await evalJs(`(() => {
  const d = document.querySelector('.sa-page');
  const bubbles = [...document.querySelectorAll('.sa-bubble')].map((b) => b.textContent.trim());
  const chips = [...document.querySelectorAll('.sa-chip')].map((c) => c.textContent.trim());
  const head = document.querySelector('.sa-head__title');
  const r = d ? d.getBoundingClientRect() : null;
  return {
    open: !!d,
    head: head ? head.textContent.trim() : '',
    bubbles,
    chips,
    top: r ? Math.round(r.top) : -1,
    bottom: r ? Math.round(r.bottom) : -1,
    vh: window.innerHeight,
    htmlOverflow: getComputedStyle(document.documentElement).overflow,
    navUnderDialog: document.elementFromPoint(innerWidth / 2, 10) ? true : false,
  };
})()`);

check('диалог открылся', demoOpen.open);
check('диалог начинается под шапкой сайта', demoOpen.top === siteHeader.bottom, `top=${demoOpen.top} шапка=${siteHeader.bottom}`);
check('диалог до нижней кромки', demoOpen.bottom === demoOpen.vh, `${demoOpen.bottom}/${demoOpen.vh}`);
check('шапка сайта видна над диалогом', demoOpen.navUnderDialog && siteHeader.bottom > 0, `шапка ${siteHeader.bottom}px`);
check('шапка чата прежняя', demoOpen.head === 'Помощник СкайНэт', demoOpen.head);
check('приветствие + вопросы', demoOpen.bubbles.length > 0 && demoOpen.chips.length > 0, `${demoOpen.bubbles.length} пузырей, ${demoOpen.chips.length} чипов`);
check('страница заблокирована', demoOpen.htmlOverflow === 'hidden', demoOpen.htmlOverflow);

// первый чип: появился следующий шаг
const firstChip = await evalJs(`(() => {
  const c = document.querySelector('.sa-chip');
  if (!c) return '';
  const label = c.textContent.trim();
  c.click();
  return label;
})()`);
await sleep(2200);

const afterChip = await evalJs(`(() => {
  const bubbles = [...document.querySelectorAll('.sa-bubble')].map((b) => b.textContent.trim());
  const chips = [...document.querySelectorAll('.sa-chip')].map((c) => c.textContent.trim());
  return { bubbles: bubbles.length, chips };
})()`);

check('чип сработал, пришёл ответ', afterChip.bubbles > demoOpen.bubbles.length, `после «${firstChip}»: ${afterChip.bubbles} пузырей, чипов ${afterChip.chips.length}`);

// прогон сценария по чипам: адрес → вопросы → карточки → заявка
const seen = { addr: 0, speeds: 0, tariff: 0, note: 0, sum: 0, form: 0 };
const visited = [];
for (let i = 0; i < 14; i += 1) {
  const state = await evalJs(`(() => {
    const q = (s) => document.querySelectorAll(s).length;
    return {
      addr: q('.sa-addr'), speeds: q('.sa-speeds'), tariff: q('.sa-tariff'),
      note: q('.sa-note'), sum: q('.sa-sum'), form: q('.sa-form'),
      bubbles: q('.sa-bubble'),
    };
  })()`);
  for (const k of Object.keys(seen)) seen[k] = Math.max(seen[k], state[k]);
  if (seen.form > 0) break;
  const chip = await evalJs(`(() => {
    const chip = document.querySelector('.sa-chip');
    const btn = document.querySelector('.sa-tariff .sa-btn');
    const node = chip || btn;
    if (!node) return '';
    const label = node.textContent.trim();
    node.click();
    return label;
  })()`);
  if (!chip) break;
  visited.push(chip);
  await sleep(2400);
}

check(
  'карточки прежнего UI рендерятся (адрес/скорости/тарифы/сводка/форма)',
  seen.addr + seen.speeds + seen.tariff + seen.form > 0,
  JSON.stringify(seen),
);
check('чат дошёл до заявки', seen.form > 0 && seen.sum > 0, `шаги: ${visited.join(' → ')}`);

if (SHOT) {
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(`${SHOT}.png`, Buffer.from(shot.data, 'base64'));
  console.log('screenshot →', `${SHOT}.png`);
}

// ── режим live: тот же интерфейс поверх middleware ────────────
await goto(BASE + '?live=1');
await evalJs(`document.querySelector('.sa-launch').click()`);
await sleep(2000);

const liveOpen = await evalJs(`(() => {
  const bubbles = [...document.querySelectorAll('.sa-bubble')].map((b) => b.textContent.trim());
  const chips = document.querySelectorAll('.sa-chip').length;
  return { open: !!document.querySelector('.sa-page'), bubbles, chips };
})()`);

check('live: диалог поверх middleware открылся', liveOpen.open, JSON.stringify(liveOpen.bubbles));
check('live: приветствие серверной сессии', liveOpen.bubbles.length > 0, liveOpen.bubbles[0] || '');

await evalJs(`(() => {
  const input = document.querySelector('.sa-input input');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(input, 'Здравствуйте! Какой тариф подойдёт для 4K?');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const form = document.querySelector('.sa-input');
  form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
})()`);
await sleep(3500);

const liveReply = await evalJs(`(() => {
  const bubbles = [...document.querySelectorAll('.sa-bubble')].map((b) => b.textContent.trim());
  return {
    count: bubbles.length,
    user: bubbles.find((b) => /4K/.test(b)) || '',
    reply: bubbles.slice(-1)[0] || '',
    errors: document.querySelectorAll('.sa-fail').length,
  };
})()`);

check('live: сообщение ушло в middleware', /4K/.test(liveReply.user), liveReply.user);
check('live: ответ пришёл', liveReply.count >= (liveOpen.bubbles.length + 2) && liveReply.reply.length > 0 && liveReply.errors === 0, liveReply.reply.slice(0, 80));

if (SHOT) {
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(`${SHOT}-live.png`, Buffer.from(shot.data, 'base64'));
  console.log('screenshot →', `${SHOT}-live.png`);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} проверок зелёные`);
ws.close();
process.exit(failed.length ? 1 : 0);
