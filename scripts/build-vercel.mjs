// Сборка для Vercel (Build Output API v3): .vercel/output/
//   static/                 — Mini App из dist/ (с меткой selfhost в index.html);
//   functions/api/main.func — бот одной функцией (selfhost/vercel/function.js, sdk подставлен);
//   config.json             — маршруты: /api/* → функция, остальное — файлы и SPA.
// Запускается после `npm run build` (см. "vercel-build" в package.json). На продакшен-сборке
// Vercel с заданными BOT_TOKEN и базой сразу ставит вебхук и кнопку — как /api/setup.
//
// Флаг --local-db — только для проверки на своём компьютере: база через обычный
// @libsql/client (файл), а не HTTPS-клиент Turso.
import { build } from 'vite';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const abs = (/** @type {string} */ p) => path.join(ROOT, p);
const localDb = process.argv.includes('--local-db');
const OUT = abs(process.env.VERCEL_OUTPUT_DIR || '.vercel/output');
const FUNC = path.join(OUT, 'functions/api/main.func');

// Та же политика, что в tgcloud.jsonc и selfhost/server.js.
const CSP = "default-src 'self'; script-src 'self' https://telegram.org 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' https://telegram.org data: blob:; worker-src 'self' blob:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'";

if (!existsSync(abs('dist/index.html'))) throw new Error('Нет dist/ — сначала npm run build');
rmSync(OUT, { recursive: true, force: true });

// 1. Mini App.
const STATIC = path.join(OUT, 'static');
mkdirSync(STATIC, { recursive: true });
cpSync(abs('dist'), STATIC, { recursive: true });
const indexFile = path.join(STATIC, 'index.html');
writeFileSync(indexFile, readFileSync(indexFile, 'utf8')
  .replace('<head>', '<head>\n    <meta name="app-runtime" content="selfhost" />'));

// 2. Функция: один пакет со всеми зависимостями, `sdk` — реализация selfhost/.
await build({
  configFile: false,
  root: ROOT,
  logLevel: 'warn',
  resolve: {
    alias: [
      { find: /^sdk$/, replacement: abs('selfhost/sdk.js') },
      { find: /^sdk\/db$/, replacement: abs('sdk-shim/db.js') },
      { find: /^sdk\/api$/, replacement: abs('selfhost/api.js') },
      { find: /^sdk\/fetch$/, replacement: abs('sdk-shim/fetch.js') },
      // В облаке — HTTPS-клиент без нативных модулей.
      ...(localDb ? [] : [{ find: /^@libsql\/client$/, replacement: '@libsql/client/web' }]),
    ],
  },
  ssr: { noExternal: true, target: 'node', ...(localDb ? { external: ['@libsql/client', 'libsql'] } : {}) },
  build: {
    ssr: abs('selfhost/vercel/function.js'),
    outDir: FUNC,
    emptyOutDir: true,
    target: 'node20',
    minify: false,
    copyPublicDir: false,
    rolldownOptions: {
      external: ['bufferutil', 'utf-8-validate'],
      output: { format: 'es', entryFileNames: 'index.mjs', chunkFileNames: 'chunks/[name]-[hash].mjs' },
    },
  },
});
const nodeMajor = Number(process.versions.node.split('.')[0]);
writeFileSync(path.join(FUNC, '.vc-config.json'), JSON.stringify({
  runtime: `nodejs${Math.min(Math.max(nodeMajor, 20), 24)}.x`,
  handler: 'index.mjs',
  launcherType: 'Nodejs',
  shouldAddHelpers: false,
  maxDuration: 60,
}, null, 2));

// 3. Маршруты.
const security = { 'Content-Security-Policy': CSP, 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
writeFileSync(path.join(OUT, 'config.json'), JSON.stringify({
  version: 3,
  routes: [
    { src: '/(.*)', headers: security, continue: true },
    { src: '/assets/(.*)', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '/api/(.*)', dest: '/api/main?route=$1' },
    { handle: 'filesystem' },
    { src: '/(.*)', headers: { 'Cache-Control': 'no-cache' }, dest: '/index.html' },
  ],
}, null, 2));
console.log(`Vercel: ${path.relative(ROOT, OUT)} готов (${localDb ? 'локальная база' : 'Turso'}).`);

// 4. Продакшен-сборка на Vercel: сразу подключить бота (ошибка здесь сборку не валит —
//    тогда поможет страница /api/setup).
if (process.env.VERCEL_ENV === 'production' && process.env.BOT_TOKEN) {
  const host = (process.env.VERCEL_PROJECT_PRODUCTION_URL || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  try {
    if (!host) throw new Error('нет VERCEL_PROJECT_PRODUCTION_URL');
    const fn = await import(pathToFileURL(path.join(FUNC, 'index.mjs')).href);
    const { me, warnings } = await fn.setup(`https://${host}`);
    console.log(`Бот @${me.username} подключён: вебхук и кнопка «Открыть» → https://${host}`);
    for (const w of warnings) console.warn(`⚠️  ${w}`);
  } catch (e) {
    console.warn(`⚠️  Бот пока не подключён (${/** @type {any} */ (e)?.message ?? e}). После настройки откройте https://${host || '<проект>.vercel.app'}/api/setup`);
  }
}
