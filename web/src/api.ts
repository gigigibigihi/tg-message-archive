// initData добавляет и проверяет платформа. Таймаут; повтор только для читающих запросов.
import { tg } from './telegram';
import { t } from './i18n';

export class ApiError extends Error {
  code: string;
  type: string;
  parameters: Record<string, unknown>;
  constructor(message: string, type: string, parameters: Record<string, unknown>) {
    super(message);
    this.type = type;
    this.parameters = parameters;
    this.code = String(parameters?.code ?? type);
  }
}

const READ_ONLY = new Set(['bootstrap', 'feed', 'chats', 'chatHistory', 'event', 'media', 'search', 'stats', 'insights', 'contact', 'file']);
export const TIMEOUT_MS = 20_000;

// Свой рантайм (selfhost/) помечает index.html этой меткой: там Serverless.call не работает,
// endpoints доступны как POST /api/<имя>, initData идёт заголовком и проверяется сервером.
export const isSelfHost = () => document.querySelector('meta[name="app-runtime"]')?.getAttribute('content') === 'selfhost';

async function callHttp<T>(name: string, input: Record<string, unknown>, timeoutMs: number): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`/api/${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': tg?.initData ?? '' },
      body: JSON.stringify(input ?? {}),
      signal: ctrl.signal,
    });
    const body = await res.json().catch(() => null) as { ok?: boolean; result?: T; description?: string; type?: string; parameters?: Record<string, unknown> } | null;
    if (res.ok && body?.ok) return body.result as T;
    if (res.status === 401) throw new ApiError(t('app.error.openInTelegram'), 'UNAUTHORIZED', {});
    throw new ApiError(body?.description || t('ui.error.generic'), body?.type || 'ERROR', body?.parameters ?? {});
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if ((e as Error)?.name === 'AbortError') throw new ApiError(t('app.error.timeout'), 'TIMEOUT', {});
    throw new ApiError(t('ui.error.generic'), 'NETWORK_ERROR', {});
  } finally {
    clearTimeout(timer);
  }
}

function callOnce<T>(name: string, input: Record<string, unknown>, timeoutMs: number): Promise<T> {
  if (isSelfHost()) return callHttp<T>(name, input, timeoutMs);
  return new Promise((resolve, reject) => {
    const sl = tg?.Serverless;
    if (!sl) { reject(new ApiError(t('app.error.openInTelegram'), 'NO_RUNTIME', {})); return; }
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; reject(new ApiError(t('app.error.timeout'), 'TIMEOUT', {})); } }, timeoutMs);
    sl.call(name, input, (err, res) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (err) { reject(new ApiError(err.message || t('ui.error.generic'), err.type || 'ERROR', err.parameters ?? {})); return; }
      resolve(res as T);
    });
  });
}

const retriable = (e: unknown) => e instanceof ApiError && (e.type === 'TIMEOUT' || e.type === 'NETWORK_ERROR' || e.type === 'ERROR');

export async function call<T = unknown>(name: string, input: Record<string, unknown> = {}, opts: { timeoutMs?: number } = {}): Promise<T> {
  const timeout = opts.timeoutMs ?? TIMEOUT_MS;
  try {
    return await callOnce<T>(name, input, timeout);
  } catch (e) {
    if (!READ_ONLY.has(name) || !retriable(e)) throw e;
    return callOnce<T>(name, input, timeout);
  }
}
