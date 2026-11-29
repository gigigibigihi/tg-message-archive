// Свой рантайм вместо Telegram Serverless: тот же код из tgcloud/, база — SQLite-файл,
// апдейты — long polling, Mini App — локальный сервер + туннель cloudflared (если есть).
// Данные и токен лежат вне репозитория: %LOCALAPPDATA%\MessageKeeper (Windows) или
// ~/.message-keeper; другую папку задаёт MK_DATA_DIR.
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { configureApi, callApi, api } from './api.js';
import { openDb } from './db.js';
import { HANDLERS, dispatchUpdate, callEndpoint } from './runtime.js';
import { createServer } from './server.js';
import { runPoller } from './poller.js';
import { findCloudflared, keepTunnel } from './tunnel.js';

const log = (/** @type {any[]} */ ...a) => console.log(new Date().toLocaleTimeString('ru-RU'), ...a);
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const PROFILE_VERSION = '1';
const TOKEN_RE = /^\d+:[A-Za-z0-9_-]{30,}$/;

export function dataDir() {
  if (process.env.MK_DATA_DIR) return path.resolve(process.env.MK_DATA_DIR);
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || os.homedir(), 'MessageKeeper');
  return path.join(os.homedir(), '.message-keeper');
}

/** @param {string} file @returns {Record<string, any>} */
function readConfig(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; }
}

/** Ввод без эха: токен не остаётся на экране. @param {string} question */
function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer.trim()); });
    /** @type {any} */ (rl)._writeToOutput = () => {};
  });
}

/** Токен из BOT_TOKEN, config.json или вопроса в терминале; проверяется getMe. */
async function obtainToken(/** @type {string} */ cfgFile, /** @type {Record<string, any>} */ cfg) {
  const fromEnv = process.env.BOT_TOKEN?.trim();
  let token = fromEnv || cfg.botToken || '';
  for (;;) {
    if (!token) {
      if (!process.stdin.isTTY) throw new Error('Нет токена бота. Запустите «npm run bot» в терминале — он спросит токен.');
      console.log('\nНужен токен бота: @BotFather → Open → ваш бот → Copy (или /mybots → бот → API Token).');
      token = /** @type {string} */ (await askHidden('Вставьте токен и нажмите Enter (символы не отображаются): '));
      if (!TOKEN_RE.test(token)) { console.log('Это не похоже на токен бота (вида 123456:ABC…). Попробуйте ещё раз.'); token = ''; continue; }
    }
    configureApi({ token, apiBase: process.env.BOT_API_BASE });
    try {
      const me = await callApi('getMe');
      if (!fromEnv && cfg.botToken !== token) writeFileSync(cfgFile, JSON.stringify({ ...cfg, botToken: token }, null, 2), { mode: 0o600 });
      return { token, me };
    } catch (e) {
      const err = /** @type {any} */ (e);
      if (err?.code === 401 || err?.code === 404) {
        if (fromEnv || !process.stdin.isTTY) throw new Error('Токен бота не подошёл (Telegram ответил 401/404).', { cause: e });
        console.log('Telegram не принял этот токен. Скопируйте его заново в @BotFather.');
        token = '';
        continue;
      }
      log('Нет связи с Telegram, повтор через 10 с:', err?.description ?? err?.message ?? err);
      await sleep(10_000);
    }
  }
}

export async function start() {
  const dir = dataDir();
  mkdirSync(dir, { recursive: true });
  const cfgFile = path.join(dir, 'config.json');
  const cfg = readConfig(cfgFile);
  const { token, me } = await obtainToken(cfgFile, cfg);
  log(`Бот: @${me.username} («${me.first_name}»). Данные: ${dir}`);
  if (me.can_connect_to_business === false) log('⚠️  У бота выключен Secretary/Business Mode в @BotFather — личные чаты он не увидит.');
  // Бот уже живёт на сервере (Vercel, вебхук): опрос отсюда снял бы вебхук и увёл бота с сервера.
  const hook = await callApi('getWebhookInfo').catch(() => null);
  if (hook?.url && !process.env.MK_TAKE_OVER) {
    log(`Бот уже работает на сервере (${new URL(hook.url).host}) — здесь запускать не нужно.`);
    log('Чтобы всё же перенести его на этот компьютер: $env:MK_TAKE_OVER=1; npm run bot');
    process.exit(1);
  }

  const { created, added } = await openDb(path.join(dir, 'bot.db'));
  if (created.length) log(`База: создано таблиц — ${created.length}`);
  if (added.length) log(`База: добавлены колонки — ${added.join(', ')}`);

  // Код бота грузим после базы: модули читают её при первом вызове.
  const { default: admin } = await import('../tgcloud/lib/admin.js');
  const { syncCommands } = await import('../tgcloud/lib/commands.js');
  const { getMeta, setMeta } = await import('../tgcloud/lib/repo/state.js');
  await setMeta('bot_username', me.username);
  await setMeta('bot_id', String(me.id));
  if ((await getMeta('selfhost_profile')) !== PROFILE_VERSION) {
    const r = await admin({ setProfile: true }).catch((e) => ({ ok: false, error: e?.message ?? String(e) }));
    if (r.ok) await setMeta('selfhost_profile', PROFILE_VERSION);
    else log('Описание бота не задано:', /** @type {any} */ (r).error);
  }
  await syncCommands().catch((e) => log('Команды бота не заданы:', e?.description ?? e?.message ?? e));
  const operator = Number(process.env.OPERATOR_ID || cfg.operatorId || 0);
  if (operator > 0) await admin({ setOperator: operator, ifUnset: true });

  const port = Number(process.env.PORT || cfg.port || 8787);
  const distDir = fileURLToPath(new URL('../dist/', import.meta.url));
  const hasDist = existsSync(path.join(distDir, 'index.html'));
  const server = createServer({ distDir, token, callEndpoint });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve(null)); });

  /** @type {{ stop(): void } | null} */
  let tunnel = null;
  const bin = hasDist ? findCloudflared(dir) : null;
  if (bin) {
    tunnel = keepTunnel({
      bin, port, log,
      onUrl: async (url) => {
        const r = await admin({ setAppUrl: url });
        if (!r.ok) throw new Error(/** @type {any} */ (r).error);
        await admin({ setMenuButton: { force: true, text: 'Открыть' } });
        log(`🌐 Mini App: ${url} — кнопка «Открыть» в чате с ботом обновлена`);
      },
    });
  } else {
    // Старый адрес туннеля мёртв — убираем его из кнопок, иначе они откроют пустую страницу.
    const current = await getMeta('app_url');
    if (current && /trycloudflare\.com/.test(current)) {
      await admin({ setAppUrl: null });
      await api.setChatMenuButton({ menu_button: { type: 'commands' } }).catch(() => {});
    }
    log(hasDist
      ? `Mini App выключен: нет cloudflared (положите cloudflared.exe в ${dir}). Бот работает и без него.`
      : 'Mini App не собран (npm run build). Бот работает и без него.');
  }

  const stop = { stopped: false };
  const shutdown = () => {
    if (stop.stopped) return;
    log('Останавливаюсь…');
    stop.stopped = true;
    tunnel?.stop();
    server.close();
    setTimeout(() => process.exit(0), 500);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  log('✅ Бот запущен и слушает Telegram. Пока это окно открыто — бот работает.');
  await runPoller({ api, dispatch: dispatchUpdate, allowed: HANDLERS, log, stop });
}
