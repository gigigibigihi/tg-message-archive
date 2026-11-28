// Вызов кода бота так же, как это делает платформа: handlers/<тип апдейта> получает
// (payload, { update }), endpoints/<имя> — (input, { initData }).
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EndpointError } from './sdk.js';

const ROOT = new URL('../tgcloud/', import.meta.url);
const list = (/** @type {string} */ dir) => readdirSync(fileURLToPath(new URL(dir, ROOT)))
  .filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3));

export const HANDLERS = list('handlers/');
// adminRun — временный вход scripts/admin.mjs, наружу его не отдаём.
export const ENDPOINTS = list('endpoints/').filter((n) => n !== 'adminRun');

/** @type {Map<string, Promise<any>>} */
const modules = new Map();
/** @param {'handlers' | 'endpoints'} kind @param {string} name */
async function load(kind, name) {
  const key = `${kind}/${name}.js`;
  if (!modules.has(key)) modules.set(key, import(new URL(key, ROOT).href));
  return (await modules.get(key)).default;
}

/** @param {any} update */
export async function dispatchUpdate(update) {
  const type = Object.keys(update ?? {}).find((k) => k !== 'update_id');
  if (!type || !HANDLERS.includes(type)) return { skipped: type ?? 'empty' };
  const fn = await load('handlers', type);
  return fn(update[type], { update });
}

/**
 * @param {string} name @param {any} input @param {Record<string, any>} initData уже проверенные данные
 * @returns {Promise<{ status: number, body: any }>}
 */
export async function callEndpoint(name, input, initData) {
  if (!ENDPOINTS.includes(name)) return { status: 404, body: { ok: false, description: 'Not Found', type: 'NOT_FOUND' } };
  const fn = await load('endpoints', name);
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
