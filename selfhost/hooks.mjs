// Хуки загрузчика Node: модули tgcloud/ импортируют платформенный `sdk` по имени — в своём
// рантайме это локальные модули. Регистрирует selfhost/main.js до загрузки кода бота.
const MAP = {
  sdk: new URL('./sdk.js', import.meta.url).href,
  'sdk/db': new URL('../sdk-shim/db.js', import.meta.url).href,
  'sdk/api': new URL('./api.js', import.meta.url).href,
  'sdk/fetch': new URL('../sdk-shim/fetch.js', import.meta.url).href,
};

/** Синхронный хук для module.registerHooks (Node ≥ 22.15). @param {string} specifier @param {any} context @param {(s: string, c: any) => any} next */
export function resolveSync(specifier, context, next) {
  if (Object.hasOwn(MAP, specifier)) return { url: MAP[specifier], shortCircuit: true };
  return next(specifier, context);
}

/** Асинхронный хук для module.register (старые Node). @param {string} specifier @param {any} context @param {(s: string, c: any) => any} next */
export async function resolve(specifier, context, next) {
  return resolveSync(specifier, context, next);
}
