// Вызов кода бота так же, как это делает платформа: handlers/<тип апдейта> получает
// (payload, { update }), endpoints/<имя> — (input, { initData }).
// Модули приходят загрузчиками { 'путь/имя.js': () => import(...) }: на своём компьютере их
// собирает runtime.js по папкам, в сборке для Vercel — import.meta.glob.
import { EndpointError } from './sdk.js';

/** @typedef {Record<string, () => Promise<any>>} Loaders */

const nameOf = (/** @type {string} */ p) => p.replace(/\\/g, '/').split('/').pop()?.replace(/\.js$/, '') ?? '';

/** @param {Loaders} loaders */
const byName = (loaders) => new Map(Object.entries(loaders).map(([p, load]) => [nameOf(p), load]));

/** @param {{ handlers: Loaders, endpoints: Loaders }} o */
export function createRuntime({ handlers, endpoints }) {
  const h = byName(handlers);
  const ep = byName(endpoints);
  // adminRun — временный вход scripts/admin.mjs, наружу его не отдаём.
  ep.delete('adminRun');
  /** @type {Map<string, Promise<any>>} */
  const cache = new Map();
  /** @param {Map<string, () => Promise<any>>} m @param {string} kind @param {string} name */
  const load = async (m, kind, name) => {
    const key = `${kind}/${name}`;
    if (!cache.has(key)) cache.set(key, /** @type {() => Promise<any>} */ (m.get(name))());
    return (await cache.get(key)).default;
  };

  const HANDLERS = [...h.keys()].sort();
  const ENDPOINTS = [...ep.keys()].sort();

  /** @param {any} update */
  async function dispatchUpdate(update) {
    const type = Object.keys(update ?? {}).find((k) => k !== 'update_id');
    if (!type || !h.has(type)) return { skipped: type ?? 'empty' };
    const fn = await load(h, 'handlers', type);
    return fn(update[type], { update });
  }

  /**
   * @param {string} name @param {any} input @param {Record<string, any>} initData уже проверенные данные
   * @returns {Promise<{ status: number, body: any }>}
   */
  async function callEndpoint(name, input, initData) {
    if (!ep.has(name)) return { status: 404, body: { ok: false, description: 'Not Found', type: 'NOT_FOUND' } };
    const fn = await load(ep, 'endpoints', name);
    try {
      const result = await fn(input && typeof input === 'object' ? input : {}, { initData });
      return { status: 200, body: { ok: true, result: result ?? null } };
    } catch (e) {
      if (e instanceof EndpointError) {
        return { status: 400, body: { ok: false, description: e.description, parameters: e.parameters, type: 'ENDPOINT_ERROR' } };
      }
      console.error(`[endpoint ${name}]`, e);
      return { status: 500, body: { ok: false, description: 'Server error', type: 'ERROR' } };
    }
  }

  return { HANDLERS, ENDPOINTS, dispatchUpdate, callEndpoint };
}
