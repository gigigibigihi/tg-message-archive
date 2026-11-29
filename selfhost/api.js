// Настоящий Bot API для своего рантайма — то же поведение, что у `api` платформы
// (docs/tgcloud-sdk.md): ответ без обёртки, сбой → BotApiError, InputFile на любой глубине →
// multipart, getFileContent/getFileStream по file_id.
// Токен в логи и тексты ошибок не попадает: URL с токеном нигде не печатается.
import { BotApiError, InputFile } from '../sdk-shim/api.js';

export { BotApiError, InputFile };

/** @type {{ token: string, base: string, fetch: typeof globalThis.fetch }} */
const state = { token: '', base: 'https://api.telegram.org', fetch: (input, init) => globalThis.fetch(input, init) };

/** @param {{ token: string, apiBase?: string, fetch?: typeof globalThis.fetch }} o */
export function configureApi(o) {
  state.token = o.token;
  if (o.apiBase) state.base = o.apiBase.replace(/\/$/, '');
  if (o.fetch) state.fetch = o.fetch;
}

/** @param {InputFile} f */
const blobOf = (f) => new Blob([/** @type {any} */ (f.bytes)], { type: f.type || 'application/octet-stream' });

/**
 * Тело запроса: JSON, если файлов нет; иначе multipart. Файл верхнего уровня (document, photo…)
 * идёт полем формы напрямую, вложенный (media в sendMediaGroup) — через attach://.
 * @param {Record<string, any>} params
 */
export function encodeParams(params) {
  /** @type {{ name: string, file: InputFile }[]} */
  const nested = [];
  let hasFiles = false;
  /** @param {any} v @returns {any} */
  const walk = (v) => {
    if (v instanceof InputFile) { hasFiles = true; const name = `file${nested.length}`; nested.push({ name, file: v }); return `attach://${name}`; }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object' && !(v instanceof Uint8Array)) {
      return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  /** @type {[string, any][]} */
  const fields = [];
  /** @type {[string, InputFile][]} */
  const top = [];
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v === undefined) continue;
    if (v instanceof InputFile) { hasFiles = true; top.push([k, v]); } else fields.push([k, walk(v)]);
  }
  if (!hasFiles) return { json: Object.fromEntries(fields) };
  const form = new FormData();
  for (const [k, v] of fields) form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  for (const [k, f] of top) form.append(k, blobOf(f), f.filename);
  for (const { name, file } of nested) form.append(name, blobOf(file), file.filename);
  return { form };
}

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** @param {string} method @param {Record<string, any>} [params] */
export async function callApi(method, params = {}, attempt = 0) {
  if (!state.token) throw new Error('selfhost api: токен бота не задан');
  const enc = encodeParams(params);
  let res;
  try {
    res = await state.fetch(`${state.base}/bot${state.token}/${method}`, enc.form
      ? { method: 'POST', body: enc.form }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(enc.json) });
  } catch (e) {
    // Сетевой сбой (чаще всего оборванное соединение): повторить, затем отдать как 503 —
    // код бота считает такую ошибку временной и ставит сообщение в очередь.
    // Текст без URL: в нём токен.
    if (attempt < 2) { await sleep(300 * (attempt + 1)); return callApi(method, params, attempt + 1); }
    throw new BotApiError(method, 503, `Network error: ${/** @type {any} */ (e)?.cause?.code ?? /** @type {any} */ (e)?.name ?? 'fetch failed'}`);
  }
  /** @type {any} */
  let body = null;
  try { body = await res.json(); } catch { /* не JSON — ниже как ошибка HTTP */ }
  if (body?.ok) return body.result;
  let code = Number(body?.error_code ?? res.status);
  let description = String(body?.description ?? res.statusText ?? 'Error');
  const parameters = body?.parameters ?? {};
  // 429: подождать и повторить (как ретраи платформы), но не дольше 30 с.
  if (code === 429 && attempt < 2 && Number(parameters.retry_after) <= 30) {
    await sleep(Number(parameters.retry_after) * 1000 + 250);
    return callApi(method, params, attempt + 1);
  }
  // Метода нет в этом Bot API (rich-сообщения) — как отказ 400: код сам переходит на HTML.
  if (code === 404 && method === 'sendRichMessage') { code = 400; description = `Bad Request: ${method} is not supported`; }
  throw new BotApiError(method, code, description, parameters);
}

/** @param {string | { file_id: string }} f */
async function download(f) {
  const fileId = typeof f === 'string' ? f : f?.file_id;
  const file = await callApi('getFile', { file_id: fileId });
  if (!file?.file_path) throw new BotApiError('getFile', 400, 'Bad Request: file is not available');
  const res = await state.fetch(`${state.base}/file/bot${state.token}/${file.file_path}`);
  if (!res.ok) throw new BotApiError('getFile', res.status, `Download failed: ${res.status}`);
  const info = { ...file };
  delete info.file_path;
  return { info, res };
}

/** @type {Record<string, (params?: any) => Promise<any>>} */
export const api = /** @type {any} */ (new Proxy({}, {
  get(_, method) {
    if (typeof method !== 'string' || method === 'then') return undefined;
    if (method === 'getFileContent') return async (/** @type {any} */ f) => new Uint8Array(await (await download(f)).res.arrayBuffer());
    if (method === 'getFileStream') {
      return async (/** @type {any} */ f) => {
        const { info, res } = await download(f);
        return { file: info, body: res.body, bytes: async () => new Uint8Array(await res.arrayBuffer()), get bodyUsed() { return res.bodyUsed; } };
      };
    }
    return (/** @type {any} */ params) => callApi(method, params ?? {});
  },
}));

export default api;
