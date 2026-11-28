/**
 * Проверка виджета на прежней странице SkyNet.
 * По умолчанию страница работает с API middleware (live), ?demo=1 — локальный сценарий.
 *
 * Запуск: node dev/e2e-restore.mjs [baseUrl] [--screenshot name]
 * Требует Chrome с --remote-debugging-port и запущенный dev/run.mjs.
 */
import { writeFile } from 'node:fs/promises';

const BASE = process.argv[2] || 'http://127.0.0.1:61717/';
// --prod: проверяем сборку для деплоя (без демо-движка)
const PROD = process.argv.includes('--prod');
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
  if (result.exceptionDetails) {
    throw new Error(`${result.exceptionDetails.text} ${JSON.stringify(result.exceptionDetails.exception?.preview || '')}`);
  }
  return result.result.value;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Проверяем, что интерфейс русский даже при английской локали браузера.
await send('Emulation.setLocaleOverride', { locale: 'en-US' });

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

/** Хост-страница, плашка и шапка сайта — общие для обоих режимов. */
async function checkPageAndLauncher(label) {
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

  check(`${label}: открыта прежняя страница SkyNet`, /Подключить домашний интернет/.test(site.title), site.title);
  check(`${label}: картинки страницы на месте`, site.images > 40 && site.broken === 0, `${site.images} шт., битых ${site.broken}`);
  check(`${label}: страница длинная, как настоящая`, site.height > 5000, `${site.height}px`);

  const launcher = await evalJs(`(() => {
    const l = document.querySelector('.sa-launch');
    const svg = l && l.querySelector('svg');
    const r = l ? l.getBoundingClientRect() : { width: 0, height: 0 };
    return {
      launcher: !!l,
      size: Math.round(r.width) + 'x' + Math.round(r.height),
      text: l ? l.textContent.trim().replace(/\\s+/g, ' ') : '',
      mascotSvg: !!svg,
      dialogs: document.querySelectorAll('[role="dialog"]').length,
    };
  })()`);

  check(`${label}: плашка на месте`, launcher.launcher);
  const [pw, ph] = launcher.size.split('x').map(Number);
  check(`${label}: плашка прежняя — высота 60, ширина 225–270`, ph === 60 && pw >= 225 && pw <= 270, launcher.size);
  check(`${label}: на плашке маскот и подпись`, launcher.mascotSvg && /Помощник\s+SkyNet/.test(launcher.text), launcher.text);
  check(`${label}: диалог закрыт`, launcher.dialogs === 0);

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
    return { bottom: Math.round(bottom) };
  })()`);

  await evalJs(`document.querySelector('.sa-launch').click()`);
  await sleep(1800);

  const open = await evalJs(`(() => {
    const d = document.querySelector('.sa-page');
    const r = d ? d.getBoundingClientRect() : null;
    const head = document.querySelector('.sa-head__title');
    return {
      open: !!d,
      head: head ? head.textContent.trim() : '',
      bubbles: [...document.querySelectorAll('.sa-bubble')].map((b) => b.textContent.trim()),
      chips: document.querySelectorAll('.sa-chip').length,
      top: r ? Math.round(r.top) : -1,
      bottom: r ? Math.round(r.bottom) : -1,
      vh: window.innerHeight,
      htmlOverflow: getComputedStyle(document.documentElement).overflow,
      errors: document.querySelectorAll('.sa-fail').length,
    };
  })()`);

  check(`${label}: диалог открылся`, open.open);
  check(`${label}: диалог начинается под шапкой сайта`, open.top === siteHeader.bottom, `top=${open.top} шапка=${siteHeader.bottom}`);
  check(`${label}: диалог до нижней кромки`, open.bottom === open.vh, `${open.bottom}/${open.vh}`);
  check(`${label}: шапка чата прежняя`, open.head === 'Помощник СкайНэт', open.head);
  check(`${label}: страница заблокирована`, open.htmlOverflow === 'hidden', open.htmlOverflow);
  return open;
}

/** Отправка сообщения из строки ввода. */
async function sendMessage(text) {
  await evalJs(`(() => {
    const input = document.querySelector('.sa-composer input:not([type="file"]):not([type="checkbox"])');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(text)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const form = document.querySelector('.sa-composer') || document.querySelector('form.sa-input');
    form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  })()`);
}

// ── 1. Режим по умолчанию: живой API middleware ─────────────────
await goto(BASE);
const live = await checkPageAndLauncher('live');
check('live: приветствие пришло от сервера', live.bubbles.length > 0, live.bubbles[0] || '');
check('live: ошибок связи нет', live.errors === 0);
check('live: приветствие по-русски при английской локали', /^Здравствуйте/.test(live.bubbles[0] || ''), live.bubbles[0] || '');

// никаких блоков выбора модели над полем ввода
const uiBlocks = await evalJs(`(() => {
  const thread = document.querySelector('.sa-thread') ? document.querySelector('.sa-thread').textContent : '';
  return {
    routerBlocks: document.querySelectorAll('.sa-router-memory').length,
    details: document.querySelectorAll('.sa-page details').length,
    modelText: /Модель роутера|Router model/.test(thread),
  };
})()`);
check('live: над полем ввода нет блоков выбора модели', uiBlocks.routerBlocks === 0 && uiBlocks.details === 0 && !uiBlocks.modelText, JSON.stringify(uiBlocks));

await sendMessage('Здравствуйте! Какой тариф подойдёт для 4K?');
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
check(
  'live: ответ помощника пришёл',
  liveReply.count >= live.bubbles.length + 2 && liveReply.reply.length > 0 && liveReply.errors === 0,
  liveReply.reply.slice(0, 80),
);

// приветствие остаётся первым сообщением и после перезагрузки страницы
await send('Page.reload');
await sleep(1800);
await evalJs(`document.querySelector('.sa-launch').click()`);
await sleep(2200);
const afterReload = await evalJs(`(() => ({
  bubbles: [...document.querySelectorAll('.sa-bubble')].map((b) => b.textContent.trim()),
  users: [...document.querySelectorAll('.sa-row--user .sa-bubble')].map((b) => b.textContent.trim()),
}))()`);
check(
  'live: приветствие остаётся после перезагрузки страницы',
  /^Здравствуйте/.test(afterReload.bubbles[0] || '') && afterReload.users.some((t) => /4K/.test(t)),
  `${afterReload.bubbles.length} пузырей, пользователя ${afterReload.users.length}`,
);

// оценок под сообщениями больше нет
const noRating = await evalJs(`(() => ({
  buttons: document.querySelectorAll('.sa-rate__btn, .sa-rate').length,
  feedback: (window.__skaiFeedback || []).length,
}))()`);
check('live: под сообщениями нет кнопок оценки', noRating.buttons === 0 && noRating.feedback === 0, JSON.stringify(noRating));

// закрытие и повторное открытие окна
await evalJs(`document.querySelector('.sa-icon[title="Свернуть"]').click()`);
await sleep(700);
const closed = await evalJs(`(() => ({
  dialog: !!document.querySelector('.sa-page'),
  overflow: getComputedStyle(document.documentElement).overflow,
  launcher: !!document.querySelector('.sa-launch'),
}))()`);
check('live: окно закрывается кнопкой ✕ и страница разблокируется', !closed.dialog && closed.overflow !== 'hidden' && closed.launcher, JSON.stringify(closed));

await evalJs(`document.querySelector('.sa-launch').click()`);
await sleep(1500);
const reopened = await evalJs(`(() => ({
  dialog: !!document.querySelector('.sa-page'),
  bubbles: document.querySelectorAll('.sa-bubble').length,
}))()`);
check('live: окно открывается повторно, история на месте', reopened.dialog && reopened.bubbles >= 3, `${reopened.bubbles} пузырей`);

// ── 2b. Фото: прикрепление, согласие и доставка до DSH ──────────
const photoUi = await evalJs(`(() => ({
  attach: !!document.querySelector('.sa-input__clip'),
  fileInput: !!document.querySelector('input[type=file][accept^="image/jpeg"]'),
}))()`);
check('live: прикрепление фото доступно (whoami разрешает фото)', photoUi.attach && photoUi.fileInput, JSON.stringify(photoUi));

const photoSetup = await evalJs(`(async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 320; canvas.height = 240;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#2e7d32'; ctx.fillRect(0, 0, 320, 240);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 26px sans-serif';
  ctx.fillText('SKAI PHOTO', 40, 130);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  const file = new File([blob], 'router.jpg', { type: 'image/jpeg' });
  const input = document.querySelector('input[type=file][accept^="image/jpeg"]');
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return { size: file.size };
})()`);
await sleep(1400);

const photoDraft = await evalJs(`(() => ({
  preview: !!document.querySelector('.sa-photo-draft img'),
  consent: !!document.querySelector('.sa-photo-consent input'),
  sendDisabled: document.querySelector('.sa-input__send')?.disabled ?? null,
}))()`);
check('live: фото в предпросмотре, есть согласие', photoDraft.preview && photoDraft.consent, `${JSON.stringify(photoDraft)}, файл ${photoSetup.size} байт`);
check('live: без согласия отправка заблокирована', photoDraft.sendDisabled === true, String(photoDraft.sendDisabled));

// подпись вводим до согласия: ввод сбрасывает чекбокс
await evalJs(`(() => {
  const input = document.querySelector('.sa-composer input:not([type="file"]):not([type="checkbox"])');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(input, 'Модель роутера на наклейке');
  input.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
await sleep(200);
await evalJs(`document.querySelector('.sa-photo-consent input').click()`);
await sleep(250);
await evalJs(`document.querySelector('.sa-composer').requestSubmit()`);
await sleep(3200);

const delivered = await evalJs(`fetch('/__debug/last', { cache: 'no-store' }).then((r) => r.json())`);
check(
  'live: фото доехало до DSH (JPEG-байты с текстом)',
  delivered?.last?.jpeg === true && delivered.last.mediaBytes > 1000 && /Модель роутера/.test(delivered.last.text || ''),
  JSON.stringify({ bytes: delivered?.last?.mediaBytes, jpeg: delivered?.last?.jpeg, text: delivered?.last?.text }),
);

const photoRow = await evalJs(`(() => ({
  photos: document.querySelectorAll('.sa-row--user .sa-photo img').length,
  caption: (document.querySelector('.sa-row--user .sa-photo figcaption') || {}).textContent || '',
}))()`);
check('live: фото показано в ленте с подписью', photoRow.photos === 1 && /Модель роутера/.test(photoRow.caption), JSON.stringify(photoRow));

// ── 3. /new: окно очищается, токен удаляется, whoami выдаёт новый ──
const historyBefore = await evalJs(`fetch('/api/history', { credentials: 'include' }).then((r) => r.arrayBuffer()).then((b) => b.byteLength)`);
await sendMessage('/new');
await sleep(2600);

const afterNew = await evalJs(`(() => ({
  bubbles: [...document.querySelectorAll('.sa-bubble')].map((b) => b.textContent.trim()),
  users: document.querySelectorAll('.sa-row--user').length,
  errors: document.querySelectorAll('.sa-fail').length,
}))()`);
const historyAfter = await evalJs(`fetch('/api/history', { credentials: 'include' }).then((r) => r.arrayBuffer()).then((b) => b.byteLength)`);

check('live: /new очистил окно с сообщениями', afterNew.users === 0 && afterNew.bubbles.length === 1, `${afterNew.bubbles.length} пузырей, сообщений пользователя ${afterNew.users}`);
check('live: /new выдал новую сессию (история пуста)', historyAfter < historyBefore, `история ${historyBefore} → ${historyAfter} байт`);
check('live: после /new ошибок нет', afterNew.errors === 0);

// кнопка «Начать заново» делает то же самое
await sendMessage('Спасибо, подскажите про роутер');
await sleep(3000);
await evalJs(`document.querySelector('.sa-icon[title^="Начать заново"]').click()`);
await sleep(2600);
const afterRestart = await evalJs(`(() => ({
  bubbles: [...document.querySelectorAll('.sa-bubble')].map((b) => b.textContent.trim()),
  users: document.querySelectorAll('.sa-row--user').length,
}))()`);
check('live: кнопка «Начать заново» тоже сбрасывает диалог', afterRestart.users === 0 && afterRestart.bubbles.length === 1, `${afterRestart.bubbles.length} пузырей`);

if (SHOT) {
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(`${SHOT}-live.png`, Buffer.from(shot.data, 'base64'));
  console.log('screenshot →', `${SHOT}-live.png`);
}

// ── 1b. Прод-сборка: заготовок нет вообще ────────────────────────
if (PROD) {
  await goto(BASE + '?demo=1');
  await sleep(1200);
  await evalJs(`document.querySelector('.sa-launch').click()`);
  await sleep(2200);
  const prodDemo = await evalJs(`(() => ({
    chips: document.querySelectorAll('.sa-chip').length,
    bubbles: [...document.querySelectorAll('.sa-bubble')].map((b) => b.textContent.trim()),
  }))()`);
  check(
    'prod: ?demo=1 тоже идёт в живой API, заготовленных ответов нет',
    prodDemo.chips === 0 && /^Здравствуйте/.test(prodDemo.bubbles[0] || ''),
    `${prodDemo.bubbles.length} пузырей, чипов ${prodDemo.chips}`,
  );

  const failedProd = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failedProd.length}/${results.length} проверок зелёные (прод-сборка)`);
  ws.close();
  process.exit(failedProd.length ? 1 : 0);
}

// ── 2. Демо-сценарий на тех же данных: ?demo=1 ──────────────────
await goto(BASE + '?demo=1');
const demo = await checkPageAndLauncher('demo');
check('demo: приветствие сценария', demo.bubbles.length > 0 && demo.chips > 0, `${demo.bubbles.length} пузырей, ${demo.chips} чипов`);

const demoGreeting = demo.bubbles[0];
await sendMessage('/new');
await sleep(1800);
const demoAfterNew = await evalJs(`(() => ({
  bubbles: [...document.querySelectorAll('.sa-bubble')].map((b) => b.textContent.trim()),
  chips: document.querySelectorAll('.sa-chip').length,
}))()`);
check(
  'demo: /new сбрасывает диалог к приветствию',
  demoAfterNew.bubbles.length === demo.bubbles.length && demoAfterNew.bubbles[0] === demoGreeting && demoAfterNew.chips > 0,
  `${demoAfterNew.bubbles.length} пузырей, чипов ${demoAfterNew.chips}`,
);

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
  return { bubbles: bubbles.length, chips: document.querySelectorAll('.sa-chip').length };
})()`);
check('demo: чип сработал, пришёл ответ', afterChip.bubbles > demo.bubbles.length, `после «${firstChip}»: ${afterChip.bubbles} пузырей, чипов ${afterChip.chips}`);

// прогон сценария по чипам: адрес → вопросы → карточки → заявка
const seen = { addr: 0, speeds: 0, tariff: 0, note: 0, sum: 0, form: 0 };
const visited = [];
for (let i = 0; i < 14; i += 1) {
  const state = await evalJs(`(() => {
    const q = (s) => document.querySelectorAll(s).length;
    return {
      addr: q('.sa-addr'), speeds: q('.sa-speeds'), tariff: q('.sa-tariff'),
      note: q('.sa-note'), sum: q('.sa-sum'), form: q('.sa-form'),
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
  'demo: карточки прежнего UI рендерятся (адрес/скорости/тарифы/сводка/форма)',
  seen.addr + seen.speeds + seen.tariff + seen.form > 0,
  JSON.stringify(seen),
);
check('demo: чат дошёл до заявки', seen.form > 0 && seen.sum > 0, `шаги: ${visited.join(' → ')}`);

if (SHOT) {
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  await writeFile(`${SHOT}-demo.png`, Buffer.from(shot.data, 'base64'));
  console.log('screenshot →', `${SHOT}-demo.png`);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} проверок зелёные`);
ws.close();
process.exit(failed.length ? 1 : 0);
