/** Предел высоты и глубины одного элемента верхней части сайта, под которой
 *  открывается чат. Ограничение не даёт принять за «шапку» высокую карточку
 *  или заголовок статьи на длинной странице: на высоких экранах их верх тоже
 *  попадал в прежний 30%-й порог, и диалог сдвигался вниз, оставляя текст
 *  сайта над собой. Калибровка на стенде: 390×1500 — шапка 94 px вместо 485;
 *  414×896 и 360×780 — 94; 834×1194 — 151; 1440×1000 — 227 (высота каждого
 *  элемента в пределах 220). */
export const siteChromeLimit = 220

/** Нижняя граница верхней части сайта (шапка, навигация) в пикселях.
 *  Чат занимает всё, что ниже неё; если подходящих элементов нет — весь экран. */
export function measureSiteHeader(doc, win) {
  const vw = win.innerWidth
  let bottom = 0

  for (const el of doc.querySelectorAll('header, nav, [role="banner"]')) {
    const r = el.getBoundingClientRect()
    if (r.height < 24 || r.height > siteChromeLimit) continue
    if (r.width < vw * 0.5) continue
    if (r.top < 0 || r.top > siteChromeLimit) continue
    bottom = Math.max(bottom, r.bottom)
  }

  return Math.max(0, Math.round(bottom))
}
