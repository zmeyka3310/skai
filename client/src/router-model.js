const key = 'skai.router-model.v1';
export const routerModelLimit = 64;
export const validRouterModel = (value) => value === '' || (value.length <= routerModelLimit &&
  /\p{L}/u.test(value) && /^[\p{L}\p{N} ._()+-]+$/u.test(value) &&
  !/\b(?:s\/n|serial|password|ssid|mac)\b/i.test(value));

export function readRouterModel() {
  try {
    const value = (globalThis.localStorage.getItem(key) ?? '').trim();
    return validRouterModel(value) ? value : '';
  }
  catch { return ''; }
}

export function saveRouterModel(value) {
  const model = value.trim();
  if (!validRouterModel(model)) return false;
  try {
    if (model) globalThis.localStorage.setItem(key, model);
    else globalThis.localStorage.removeItem(key);
  } catch { return false; }
  return true;
}
