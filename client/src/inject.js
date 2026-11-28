import { createApp } from 'vue';
import App from './App.vue';
import css from './styles.css?raw';

const HOST_ID = 'skai-chat-host';
const STYLE_ID = 'skai-chat-styles';

// Повторная загрузка бандла заменяет виджет, а не добавляет второй.
if (window.__skaiChat) {
  try {
    window.__skaiChat.unmount();
  } catch {
    /* размонтирование не должно ломать загрузку */
  }
  document.getElementById(HOST_ID)?.remove();
}

// Стили едут внутри JS, поэтому сборка даёт ровно один файл.
let style = document.getElementById(STYLE_ID);
if (!style) {
  style = document.createElement('style');
  style.id = STYLE_ID;
  document.head.appendChild(style);
}
style.textContent = css;

/** Конфигурация: window.__SKAI = { apiBase, operatorHref } или data-api-base на теге скрипта. */
function resolveConfig() {
  const injected = window.__SKAI || {};
  const script =
    document.currentScript ||
    [...document.scripts].reverse().find((tag) => tag.src && /(?:^|\/)inject\.js(?:[?#]|$)/.test(tag.src));
  return {
    apiBase: injected.apiBase || (script && script.dataset.apiBase) || '/api',
    operatorHref: injected.operatorHref || (script && script.dataset.operatorHref) || undefined,
    // live (по умолчанию) — API middleware; demo — локальный сценарий для показа интерфейса
    mode: injected.mode || (script && script.dataset.mode) || undefined,
    // язык интерфейса: по умолчанию русский, английский — только явно
    lang: injected.lang || (script && script.dataset.lang) || undefined,
  };
}

// Нулевой якорь: приложение позиционируется само через position: fixed.
const host = document.createElement('div');
host.id = HOST_ID;
host.style.cssText =
  'position:fixed;right:0;bottom:0;width:0;height:0;margin:0;padding:0;border:0;overflow:visible;z-index:2147483640;pointer-events:none;';
document.body.appendChild(host);

window.__skaiChat = createApp(App, { config: resolveConfig() }).mount(host);
