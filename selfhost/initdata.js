// Проверка initData Mini App — то, что на платформе делает она сама
// (core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app).
import { createHmac, timingSafeEqual } from 'node:crypto';

const JSON_FIELDS = new Set(['user', 'receiver', 'chat']);

/**
 * @param {string | null | undefined} raw строка Telegram.WebApp.initData
 * @param {string} token токен бота
 * @param {{ maxAgeSec?: number, now?: number }} [o]
 * @returns {Record<string, any> | null} разобранные данные (как initDataUnsafe) или null, если подпись не сошлась
 */
export function verifyInitData(raw, token, o = {}) {
  if (!raw || typeof raw !== 'string' || !token) return null;
  const params = new URLSearchParams(raw);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete('hash');
  const pairs = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const check = pairs.map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const calc = createHmac('sha256', secret).update(check).digest('hex');
  if (!timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) return null;
  const authDate = Number(params.get('auth_date'));
  const now = o.now ?? Date.now();
  if (!Number.isFinite(authDate) || now / 1000 - authDate > (o.maxAgeSec ?? 86_400)) return null;
  /** @type {Record<string, any>} */
  const out = {};
  for (const [k, v] of pairs) {
    if (JSON_FIELDS.has(k)) {
      try { out[k] = JSON.parse(v); } catch { return null; }
    } else out[k] = k === 'auth_date' ? authDate : v;
  }
  return out;
}

/** Подписать initData — для тестов. @param {Record<string, any>} data @param {string} token */
export function signInitData(data, token) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(data)) params.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  const check = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
  return params.toString();
}
