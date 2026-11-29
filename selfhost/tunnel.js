// Mini App открывается только по https. На своём компьютере адрес даёт быстрый туннель
// Cloudflare (cloudflared, без регистрации): https://<слова>.trycloudflare.com. Адрес меняется
// при каждом запуске туннеля — бот сам записывает новый в кнопки и меню.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

/** Путь к cloudflared: переменная CLOUDFLARED_PATH, папка данных бота или PATH. @param {string} dataDir */
export function findCloudflared(dataDir) {
  const exe = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  const candidates = [process.env.CLOUDFLARED_PATH, path.join(dataDir, exe)].filter(Boolean);
  for (const c of candidates) if (existsSync(/** @type {string} */ (c))) return /** @type {string} */ (c);
  const r = spawnSync(exe, ['--version'], { stdio: 'ignore', windowsHide: true });
  return r.status === 0 ? exe : null;
}

/**
 * Держит туннель поднятым: при падении перезапускает и сообщает новый адрес.
 * @param {{ bin: string, port: number, onUrl: (url: string) => Promise<void> | void, log: (...a: any[]) => void }} o
 */
export function keepTunnel({ bin, port, onUrl, log }) {
  let stopped = false;
  /** @type {import('node:child_process').ChildProcess | null} */
  let child = null;
  let backoff = 5_000;
  const start = () => {
    if (stopped) return;
    child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { windowsHide: true });
    let announced = false;
    const scan = (/** @type {Buffer} */ chunk) => {
      const m = !announced && URL_RE.exec(chunk.toString());
      if (!m) return;
      announced = true;
      backoff = 5_000;
      Promise.resolve(onUrl(m[0])).catch((e) => log('туннель: не удалось записать адрес:', e?.message ?? e));
    };
    child.stdout?.on('data', scan);
    child.stderr?.on('data', scan);
    child.on('exit', (code) => {
      if (stopped) return;
      log(`туннель остановился (код ${code}), перезапуск через ${Math.round(backoff / 1000)} с`);
      setTimeout(start, backoff);
      backoff = Math.min(backoff * 2, 5 * 60_000);
    });
    child.on('error', (e) => log('туннель:', e.message));
  };
  start();
  return { stop() { stopped = true; child?.kill(); } };
}
