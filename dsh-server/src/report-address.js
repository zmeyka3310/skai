const words = [
  'один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать девятнадцать',
  'двадцать тридцать сорок пятьдесят шестьдесят семьдесят восемьдесят девяносто',
  'сто двести триста четыреста пятьсот шестьсот семьсот восемьсот девятьсот',
].flatMap((row, group) => row.split(' ').map((word, i) => [word, group === 0 ? i + 1 : group === 1 ? (i + 2) * 10 : (i + 1) * 100]));
const values = new Map(words);
const streetType = new Set(['улица', 'улице', 'ул', 'проспект', 'проспекте', 'пр', 'шоссе', 'переулок', 'набережная']);
const normalize = text => text.toLowerCase().replace(/ё/g, 'е');
const stem = word => word.replace(/(?:ском|ский|ского|ская|ской)$/u, 'ск');
const streetWords = text => normalize(text).match(/\p{L}+/gu)?.filter(word => !streetType.has(word)).map(stem) ?? [];

function numberAtStart(text) {
  const digits = text.match(/^\s*([1-9]\d{0,5}[а-яa-z]?)(?![\p{L}\d])/iu);
  if (digits) return digits[1];
  let number = 0;
  let magnitude = 1000;
  for (const word of text.trim().split(/\s+/u)) {
    const value = values.get(word.replace(/[,.;!?]+$/u, ''));
    const rank = value >= 100 ? 100 : value >= 20 ? 20 : 1;
    if (!value || rank >= magnitude) break;
    number += value;
    magnitude = rank;
    if (/[,.!?;]$/u.test(word)) break;
  }
  return number ? String(number) : null;
}

export function updateReportAddress(previous, text) {
  const normalized = normalize(text);
  // Do not infer which side of a correction is authoritative. A later unambiguous
  // address can still qualify while the complaint is pending.
  if (/(?:^|[^\p{L}])(?:не\s+(?:на|по|дом|квартира)|а\s+на|друг(?:ой|ая|ом)\s+(?:улиц|дом|адрес)|ошиб[лс]|поправка)/iu.test(normalized)) return null;
  const flats = [...normalized.matchAll(/(?:^|[^\p{L}])(?:квартира|квартире|квартиру|кв\.?)\s*/gu)];
  const houses = [...normalized.matchAll(/(?:^|[^\p{L}])(?:дом|доме|д\.)\s+/gu)];
  if (flats.length > 1 || houses.length > 1) return null;
  const apartment = flats[0];
  const beforeFlat = apartment ? normalized.slice(0, apartment.index) : normalized;
  const house = [...beforeFlat.matchAll(/(?:^|[^\p{L}])(?:дом|доме|д\.)\s+/gu)].at(-1);
  let next = previous;
  if (house) {
    const houseNumber = numberAtStart(beforeFlat.slice(house.index + house[0].length));
    const street = streetWords(beforeFlat.slice(0, house.index).split(/[,;:!?]/u).filter(part => part.trim()).at(-1) ?? '');
    const candidate = street.length ? street : previous?.street;
    next = houseNumber && candidate?.length ? { house: houseNumber, street: candidate, apartment: null } : null;
  } else {
    const short = beforeFlat.trim().match(/^([\p{L}.]+(?:\s+[\p{L}.]+){0,4})\s+([1-9]\d{0,5}[а-яa-z]?)\s*[,\s]*$/u);
    if (short) next = { house: short[2], street: streetWords(short[1]), apartment: null };
    else if (!apartment && /(?:^|\s)(?:улица|улице|проспект|проспекте|шоссе|переулок|набережная)(?:\s|[,.]|$)/u.test(beforeFlat)) {
      next = { house: null, street: streetWords(beforeFlat), apartment: null };
    } else if (!apartment && previous && /^(?:на|по)\s+[\p{L}]/u.test(beforeFlat.trim())) {
      next = { house: null, street: streetWords(beforeFlat), apartment: null };
    }
  }
  if (!apartment || !next) return next;
  return { ...next, apartment: numberAtStart(normalized.slice(apartment.index + apartment[0].length)) };
}

export function matchesReportAddress(provided, address, apartment) {
  if (!provided || !provided.apartment || provided.apartment !== normalize(apartment) || provided.house !== normalize(address.house)) return false;
  const street = streetWords(address.street);
  return street.length > 0 && provided.street.slice(-street.length).join(' ') === street.join(' ');
}
