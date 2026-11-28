/**
 * Язык интерфейса: русский по умолчанию — сайт и помощник русскоязычные, поэтому
 * английский включается только явно (`window.__SKAI.lang = 'en'` или `data-lang="en"`),
 * а не по языку браузера. Тексты — данные, а не модель.
 */
import ru from './texts.ru.js';
import en from './texts.en.js';

export function pickTexts(language) {
  const lang = String(language || '').toLowerCase();
  return lang.startsWith('en') ? en : ru;
}

const injected = typeof window !== 'undefined' ? window.__SKAI : undefined;

export default pickTexts(injected && injected.lang);
