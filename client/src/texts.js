/**
 * Выбор языка интерфейса: русский по умолчанию, английский — при языке пользователя
 * ([07 §5]). Тексты — данные, а не модель.
 */
import ru from './texts.ru.js';
import en from './texts.en.js';

export function pickTexts(language) {
  const lang = String(language || '').toLowerCase();
  return lang.startsWith('ru') || !lang ? ru : en;
}

export default pickTexts(typeof navigator !== 'undefined' ? navigator.language : 'ru');
