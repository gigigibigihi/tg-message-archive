/// <reference types="vite/client" />
// Бот на Vercel: одна функция на все /api/*.
//   POST /api/telegram — вебхук Telegram (проверяется секрет из заголовка);
//   POST /api/<имя>    — endpoints Mini App (проверяется подпись initData);
//   GET  /api/setup    — страница состояния; при необходимости ставит вебхук, кнопку и описание.
// Код бота тот же, что в tgcloud/; `sdk` подставляет scripts/build-vercel.mjs при сборке.
// База — Turso (libsql по HTTPS). Настройки — переменные окружения проекта Vercel:
//   BOT_TOKEN — токен бота; TURSO_DATABASE_URL + TURSO_AUTH_TOKEN — от интеграции Turso;
//   OPERATOR_ID — по желанию.
import { createHash, timingSafeEqual } from 'node:crypto';
import { createClient } from '@libsql/client';
import { configureApi, callApi } from '../api.js';
import { createRuntime } from '../dispatch.js';
import { attachDb, syncSchema, schemaHash } from '../db.js';
import { handleApi, json, readBody } from '../server.js';

export const runtime = createRuntime({
  handlers: import.meta.glob('../../tgcloud/handlers/*.js'),
  endpoints: import.meta.glob('../../tgcloud/endpoints/*.js'),
});

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const PROFILE_VERSION = '1';

/**
 * Настройки из окружения. Интеграция Turso может добавить к именам свой префикс —
 * тогда берём любую пару *_DATABASE_URL / *_AUTH_TOKEN с адресом libsql.
 * @param {Record<string, string | undefined>} [env]
 */
export function readEnv(env = process.env) {
  const token = env.BOT_TOKEN?.trim() ?? '';
  let url = env.TURSO_DATABASE_URL || env.LIBSQL_URL || '';
  let authToken = env.TURSO_AUTH_TOKEN || env.LIBSQL_AUTH_TOKEN || '';
  if (!url) {
    const key = Object.keys(env).sort().find((k) => /DATABASE_URL$/.test(k) && /^libsql:\/\//.test(env[k] ?? ''));
    if (key) {
      url = env[key] ?? '';
      authToken ||= env[key.replace(/DATABASE_URL$/, 'AUTH_TOKEN')] ?? env[key.replace(/URL$/, 'AUTH_TOKEN')] ?? '';
    }
  }
  // libsql:// — это WebSocket; в функции надёжнее обычный HTTPS.
  if (url.startsWith('libsql://')) url = `https://${url.slice('libsql://'.length)}`;
  const host = (env.VERCEL_PROJECT_PRODUCTION_URL || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  return { token, url, authToken, host, operator: Number(env.OPERATOR_ID || 0) };
}

/** Секрет вебхука: Telegram присылает его в заголовке, чужие запросы без него отбрасываем. @param {string} token */
export const webhookSecret = (token) => createHash('sha256').update(`message-keeper-webhook:${token}`).digest('hex').slice(0, 48);

/** @param {string} a @param {string} b */
const sameText = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

class NotConfigured extends Error {}

/** @type {Promise<{ cfg: ReturnType<typeof readEnv> }> | null} */
let ready = null;

async function init() {
  const cfg = readEnv();
  if (!cfg.token) throw new NotConfigured('BOT_TOKEN');
  if (!cfg.url) throw new NotConfigured('DATABASE');
  configureApi({ token: cfg.token, apiBase: process.env.BOT_API_BASE });
  const client = createClient({ url: cfg.url, authToken: cfg.authToken || undefined });
  attachDb(client);
  const { getMeta, setMeta } = await import('../../tgcloud/lib/repo/state.js');
  const hash = schemaHash();
  let have = null;
  try { have = await getMeta('schema_hash'); } catch { /* таблиц ещё нет */ }
  if (have !== hash) {
    await syncSchema(client);
    await setMeta('schema_hash', hash);
  }
  return { cfg };
}

/** Одна инициализация на экземпляр функции; после сбоя — заново при следующем запросе. */
const ensure = () => (ready ??= init().catch((e) => { ready = null; throw e; }));

/**
 * Вебхук, кнопка «Открыть», адрес Mini App, описание и команды бота.
 * @param {string} baseUrl https://<проект>.vercel.app
 */
export async function setup(baseUrl) {
  const { cfg } = await ensure();
  const me = await callApi('getMe');
  const { default: admin } = await import('../../tgcloud/lib/admin.js');
  const { syncCommands } = await import('../../tgcloud/lib/commands.js');
  const { getMeta, setMeta } = await import('../../tgcloud/lib/repo/state.js');
  await setMeta('bot_username', me.username);
  await setMeta('bot_id', String(me.id));
  /** @type {string[]} */
  const warnings = [];
  if (me.can_connect_to_business === false) warnings.push('В @BotFather у бота выключен Secretary Mode (Business Mode) — личные чаты он не увидит.');
  if ((await getMeta('selfhost_profile')) !== PROFILE_VERSION) {
    const r = await admin({ setProfile: true }).catch((e) => ({ ok: false, error: e?.message ?? String(e) }));
    if (r.ok) await setMeta('selfhost_profile', PROFILE_VERSION);
    else warnings.push(`Описание бота не задано: ${/** @type {any} */ (r).error}`);
  }
  await syncCommands().catch((e) => warnings.push(`Команды бота не заданы: ${e?.description ?? e?.message ?? e}`));
  if (cfg.operator > 0) await admin({ setOperator: cfg.operator, ifUnset: true });
  const app = await admin({ setAppUrl: baseUrl });
  if (!app.ok) throw new Error(/** @type {any} */ (app).error);
  await admin({ setMenuButton: { force: true, text: 'Открыть' } });
  await callApi('setWebhook', {
    url: `${baseUrl}/api/telegram`,
    secret_token: webhookSecret(cfg.token),
    allowed_updates: runtime.HANDLERS,
    max_connections: 10,
  });
  await setMeta('setup_url', baseUrl);
  return { me, warnings };
}

/** @param {import('node:http').IncomingMessage} req @param {ReturnType<typeof readEnv>} cfg */
const baseUrlOf = (req, cfg) => `https://${cfg.host || String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '')}`;

/** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
async function onWebhook(req, res) {
  const { cfg } = await ensure();
  if (!sameText(String(req.headers['x-telegram-bot-api-secret-token'] ?? ''), webhookSecret(cfg.token))) {
    return json(res, 401, { ok: false, description: 'Unauthorized' });
  }
  let update;
  try { update = JSON.parse(await readBody(req)); } catch { return json(res, 400, { ok: false, description: 'Bad Request' }); }
  // Как на компьютере: 3 попытки, затем апдейт пропускаем — иначе Telegram застрянет на нём.
  for (let attempt = 1; ; attempt++) {
    try {
      await runtime.dispatchUpdate(update);
      break;
    } catch (e) {
      console.error(`[update ${update?.update_id}] попытка ${attempt}:`, e);
      if (attempt >= 3) break;
      await sleep(1000 * attempt);
    }
  }
  return json(res, 200, { ok: true });
}

const esc = (/** @type {string} */ s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

/** @param {import('node:http').ServerResponse} res @param {number} status @param {string} title @param {string[]} lines */
function page(res, status, title, lines) {
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 16px;color:#222}
h1{font-size:22px}li{margin:6px 0}code{background:#f2f0fa;padding:1px 5px;border-radius:4px}</style></head>
<body><h1>${esc(title)}</h1><ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul></body></html>`;
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
  res.end(html);
}

/** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
async function onSetup(req, res) {
  let cfg;
  try {
    ({ cfg } = await ensure());
  } catch (e) {
    if (e instanceof NotConfigured && e.message === 'BOT_TOKEN') {
      return page(res, 503, '⚙️ Нужен токен бота', ['В Vercel: проект → <b>Settings → Environment Variables</b> → добавьте <code>BOT_TOKEN</code> (токен из @BotFather) → <b>Deployments → Redeploy</b>.']);
    }
    if (e instanceof NotConfigured) {
      return page(res, 503, '⚙️ Нужна база Turso', ['В Vercel: проект → <b>Storage → Create Database → Turso</b> → подключить к проекту → <b>Deployments → Redeploy</b>.']);
    }
    console.error('[setup]', e);
    return page(res, 500, '❌ Не удалось подключиться к базе', [esc(String(/** @type {any} */ (e)?.message ?? e)).slice(0, 300)]);
  }
  const baseUrl = baseUrlOf(req, cfg);
  try {
    const info = await callApi('getWebhookInfo');
    const force = new URL(req.url ?? '/', 'http://x').searchParams.has('force');
    /** @type {string[]} */
    let warnings = [];
    let me;
    if (force || info.url !== `${baseUrl}/api/telegram`) ({ me, warnings } = await setup(baseUrl));
    else me = await callApi('getMe');
    const lines = [
      `Бот <b>@${esc(me.username)}</b> получает сообщения через этот сервер.`,
      'Кнопка «Открыть» в чате с ботом ведёт на этот адрес.',
      'Осталось подключить бота в Telegram: <b>Настройки → Аккаунт → Автоматизация чатов</b> (Telegram Business / Чат-боты) → выбрать бота.',
      ...warnings.map((w) => `⚠️ ${esc(w)}`),
    ];
    if (info.last_error_message && !force) lines.push(`Последняя ошибка доставки у Telegram: ${esc(info.last_error_message)}`);
    return page(res, 200, '✅ Хранитель сообщений работает', lines);
  } catch (e) {
    console.error('[setup]', e);
    const err = /** @type {any} */ (e);
    const hint = err?.code === 401 || err?.code === 404 ? 'Telegram не принял BOT_TOKEN — проверьте токен в Settings → Environment Variables.' : esc(String(err?.description ?? err?.message ?? e)).slice(0, 300);
    return page(res, 500, '❌ Настройка не удалась', [hint]);
  }
}

/** Точка входа Vercel (launcherType Nodejs). @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
export default async function handler(req, res) {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const route = url.searchParams.get('route') ?? url.pathname.replace(/^\/api\/?/, '');
    if (route === 'setup' && (req.method === 'GET' || req.method === 'HEAD')) return await onSetup(req, res);
    if (req.method !== 'POST') return json(res, 405, { ok: false, description: 'Method Not Allowed', type: 'ERROR' });
    if (route === 'telegram') return await onWebhook(req, res);
    const { cfg } = await ensure();
    return await handleApi(req, res, route, { token: cfg.token, callEndpoint: runtime.callEndpoint });
  } catch (e) {
    console.error('[api]', e);
    const status = e instanceof NotConfigured ? 503 : 500;
    if (!res.headersSent) json(res, status, { ok: false, description: status === 503 ? 'Not configured' : 'Server error', type: 'ERROR' });
    else res.end();
  }
}
