// Приём апдейтов long polling'ом (getUpdates): внешний адрес не нужен, бот работает и за NAT.
// Пока компьютер выключен, Telegram хранит апдейты до суток — после включения бот их догонит.
// Апдейты обрабатываются по одному и по порядку: удаление должно прийти после сообщения.

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {{
 *   api: Record<string, (p?: any) => Promise<any>>,
 *   dispatch: (update: any) => Promise<any>,
 *   allowed: string[],
 *   log: (...a: any[]) => void,
 *   stop?: { stopped: boolean },
 *   retryDelayMs?: number,
 * }} o
 */
export async function runPoller({ api, dispatch, allowed, log, stop = { stopped: false }, retryDelayMs = 2000 }) {
  // Вебхук и getUpdates взаимоисключающие. Отложенные апдейты не сбрасываем.
  await api.deleteWebhook({ drop_pending_updates: false }).catch((e) => log('deleteWebhook:', e?.description ?? e));
  /** @type {number | undefined} */
  let offset;
  while (!stop.stopped) {
    let updates;
    try {
      updates = await api.getUpdates({ offset, timeout: 50, allowed_updates: allowed });
    } catch (e) {
      const err = /** @type {any} */ (e);
      if (err?.code === 409) log('⚠️  Конфликт: этот бот уже запущен в другом месте (или у него стоит вебхук). Повтор через 30 с.');
      else log('getUpdates:', err?.description ?? err?.message ?? err);
      await sleep(err?.code === 409 ? 30_000 : 3_000);
      continue;
    }
    for (const u of updates ?? []) {
      await handle(u, dispatch, log, retryDelayMs);
      offset = u.update_id + 1;
    }
  }
}

/** Три попытки, как ретраи доставки у платформы; повтор безопасен — updateHandler отсекает дубли. */
async function handle(/** @type {any} */ u, /** @type {(u: any) => Promise<any>} */ dispatch, /** @type {(...a: any[]) => void} */ log, /** @type {number} */ delay) {
  const type = Object.keys(u ?? {}).find((k) => k !== 'update_id') ?? '?';
  for (let attempt = 1; ; attempt++) {
    try {
      await dispatch(u);
      return;
    } catch (e) {
      const err = /** @type {any} */ (e);
      if (attempt >= 3) { log(`❌ апдейт ${u.update_id} (${type}) не обработан:`, err?.message ?? err); return; }
      await sleep(delay * attempt);
    }
  }
}
