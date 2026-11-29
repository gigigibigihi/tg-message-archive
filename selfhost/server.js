// HTTP-сервер своего рантайма: собранный Mini App из dist/ и POST /api/<имя> для endpoints.
// initData проверяется здесь (на платформе это делает она). Слушает только 127.0.0.1 —
// наружу его выводит туннель (selfhost/tunnel.js).
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { verifyInitData } from './initdata.js';

const MIME = /** @type {Record<string, string>} */ ({
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.map': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.wasm': 'application/wasm',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
});
// Та же политика, что в tgcloud.jsonc; frame-ancestors не задаём — Telegram Web открывает Mini App в iframe.
const CSP = "default-src 'self'; script-src 'self' https://telegram.org 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' https://telegram.org data: blob:; worker-src 'self' blob:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'";
const SECURITY = { 'Content-Security-Policy': CSP, 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
export const MAX_BODY = 64 * 1024 * 1024; // ответ с файлом приходит base64 — с запасом к лимитам Bot API
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** @param {http.ServerResponse} res @param {number} status @param {any} body */
export function json(res, status, body) {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY });
  res.end(s);
}

/** @param {http.IncomingMessage} req */
export function readBody(req) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * POST /api/<имя>: проверка подписи initData и вызов endpoint (общий для своего сервера и Vercel).
 * @param {http.IncomingMessage} req @param {http.ServerResponse} res @param {string} name
 * @param {{ token: string, callEndpoint: (name: string, input: any, initData: any) => Promise<{ status: number, body: any }> }} o
 */
export async function handleApi(req, res, name, { token, callEndpoint }) {
  if (!NAME.test(name)) return json(res, 404, { ok: false, description: 'Not Found', type: 'NOT_FOUND' });
  const initData = verifyInitData(String(req.headers['x-telegram-init-data'] ?? ''), token);
  if (!initData) return json(res, 401, { ok: false, description: 'Unauthorized', type: 'UNAUTHORIZED' });
  let input;
  try {
    const raw = await readBody(req);
    input = raw ? JSON.parse(raw) : {};
  } catch (e) {
    const status = /** @type {any} */ (e)?.status ?? 400;
    return json(res, status, { ok: false, description: status === 413 ? 'Payload Too Large' : 'Bad Request', type: 'ERROR' });
  }
  const r = await callEndpoint(name, input, initData);
  return json(res, r.status, r.body);
}

/**
 * @param {{ distDir: string, token: string, callEndpoint: (name: string, input: any, initData: any) => Promise<{ status: number, body: any }> }} o
 */
export function createServer({ distDir, token, callEndpoint }) {
  const root = path.resolve(distDir);
  /** @type {string | null} */
  let indexHtml = null;
  // Метка для web/src/api.ts: на своём рантайме Mini App ходит в /api сам, а не через Serverless.call.
  const index = async () => (indexHtml ??= (await readFile(path.join(root, 'index.html'), 'utf8'))
    .replace('<head>', '<head>\n    <meta name="app-runtime" content="selfhost" />'));


  /** @param {http.ServerResponse} res @param {string} pathname @param {boolean} head */
  async function serveStatic(res, pathname, head) {
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { rel = '/'; }
    const file = path.resolve(root, `.${path.posix.normalize(rel)}`);
    const inside = file === root || file.startsWith(root + path.sep);
    let st = null;
    if (inside) st = await stat(file).catch(() => null);
    const ext = path.extname(file).toLowerCase();
    if (!st?.isFile() || path.basename(file) === 'index.html') {
      // SPA: адрес без расширения — это маршрут приложения.
      if (inside && (ext === '' || path.basename(file) === 'index.html')) {
        const html = await index();
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache', ...SECURITY });
        return res.end(head ? undefined : html);
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY });
      return res.end('Not Found');
    }
    const immutable = rel.startsWith('/assets/');
    res.writeHead(200, {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'Content-Length': st.size,
      ...SECURITY,
    });
    return res.end(head ? undefined : await readFile(file));
  }

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        if (req.method !== 'POST') return json(res, 405, { ok: false, description: 'Method Not Allowed', type: 'ERROR' });
        return await handleApi(req, res, url.pathname.slice('/api/'.length), { token, callEndpoint });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { ok: false, description: 'Method Not Allowed', type: 'ERROR' });
      return await serveStatic(res, url.pathname, req.method === 'HEAD');
    } catch (e) {
      console.error('[http]', e);
      if (!res.headersSent) json(res, 500, { ok: false, description: 'Server error', type: 'ERROR' });
      else res.end();
    }
  });
}
