// База своего рантайма: SQLite через libsql — файл на компьютере или Turso в облаке (Vercel).
// Таблицы и индексы из tgcloud/schema.js создаются сами; новые колонки после обновления кода
// добавляются ALTER TABLE. Удалений и смены типов здесь нет — как и `tgcloud migrate --safe`.
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { is } from 'drizzle-orm';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import * as schema from '../tgcloud/schema.js';
import { __setDb } from '../sdk-shim/db.js';
import { tableDdl, columnDdl } from '../sdk-shim/testdb.js';

const ifNotExists = (/** @type {string} */ s) => s
  .replace(/^CREATE TABLE /, 'CREATE TABLE IF NOT EXISTS ')
  .replace(/^CREATE (UNIQUE )?INDEX /, 'CREATE $1INDEX IF NOT EXISTS ');

const tables = () => /** @type {SQLiteTable[]} */ (Object.values(schema).filter((t) => is(t, SQLiteTable)));

/** Отпечаток схемы: меняется вместе с tgcloud/schema.js — по нему видно, пора ли сверять таблицы. */
export function schemaHash() {
  const ddl = tables().flatMap((t) => tableDdl(t)).join(';\n');
  return createHash('sha256').update(ddl).digest('hex').slice(0, 16);
}

/**
 * Создаёт недостающие таблицы, индексы и колонки.
 * @param {import('@libsql/client').Client} client
 * @returns {Promise<{ created: string[], added: string[] }>}
 */
export async function syncSchema(client) {
  const created = [];
  const added = [];
  for (const t of tables()) {
    const cfg = getTableConfig(t);
    const exists = (await client.execute({ sql: "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", args: [cfg.name] })).rows.length > 0;
    if (exists) {
      const have = new Set((await client.execute(`PRAGMA table_info("${cfg.name}")`)).rows.map((r) => String(r.name)));
      for (const c of cfg.columns) {
        if (have.has(c.name)) continue;
        try {
          await client.execute(`ALTER TABLE "${cfg.name}" ADD COLUMN ${columnDdl(c, { addable: true })}`);
          added.push(`${cfg.name}.${c.name}`);
        } catch (e) {
          // Два экземпляра на Vercel могли сверять схему одновременно — колонка уже есть.
          if (!/duplicate column/i.test(String(/** @type {any} */ (e)?.message))) throw e;
        }
      }
    } else {
      created.push(cfg.name);
    }
    for (const stmt of tableDdl(t)) await client.execute(ifNotExists(stmt));
  }
  return { created, added };
}

/** Подключает клиент как `db` из sdk для кода бота. @param {import('@libsql/client').Client} client */
export function attachDb(client) {
  __setDb(drizzle({ client, schema }));
}

/**
 * База на компьютере: файл (или ':memory:').
 * @param {string} file
 * @returns {Promise<{ client: import('@libsql/client').Client, created: string[], added: string[] }>}
 */
export async function openDb(file) {
  const client = createClient({ url: file === ':memory:' ? ':memory:' : pathToFileURL(file).href });
  if (file !== ':memory:') await client.execute('PRAGMA journal_mode=WAL');
  const { created, added } = await syncSchema(client);
  attachDb(client);
  return { client, created, added };
}
