// База своего рантайма: SQLite-файл через libsql. Таблицы и индексы из tgcloud/schema.js
// создаются при запуске; новые колонки после обновления кода добавляются сами (ALTER TABLE).
// Удалений и смены типов здесь нет — как и `tgcloud migrate --safe`.
import { pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { is } from 'drizzle-orm';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { __setDb } from '../sdk-shim/db.js';
import { tableDdl, columnDdl } from '../sdk-shim/testdb.js';

const ifNotExists = (/** @type {string} */ s) => s
  .replace(/^CREATE TABLE /, 'CREATE TABLE IF NOT EXISTS ')
  .replace(/^CREATE (UNIQUE )?INDEX /, 'CREATE $1INDEX IF NOT EXISTS ');

/**
 * @param {string} file путь к файлу базы или ':memory:'
 * @returns {Promise<{ client: import('@libsql/client').Client, created: string[], added: string[] }>}
 */
export async function openDb(file) {
  const client = createClient({ url: file === ':memory:' ? ':memory:' : pathToFileURL(file).href });
  if (file !== ':memory:') await client.execute('PRAGMA journal_mode=WAL');
  const schema = await import('../tgcloud/schema.js');
  const created = [];
  const added = [];
  for (const t of Object.values(schema)) {
    if (!is(t, SQLiteTable)) continue;
    const cfg = getTableConfig(t);
    const exists = (await client.execute({ sql: "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", args: [cfg.name] })).rows.length > 0;
    if (exists) {
      const have = new Set((await client.execute(`PRAGMA table_info("${cfg.name}")`)).rows.map((r) => String(r.name)));
      for (const c of cfg.columns) {
        if (have.has(c.name)) continue;
        await client.execute(`ALTER TABLE "${cfg.name}" ADD COLUMN ${columnDdl(c, { addable: true })}`);
        added.push(`${cfg.name}.${c.name}`);
      }
    } else {
      created.push(cfg.name);
    }
    for (const stmt of tableDdl(t)) await client.execute(ifNotExists(stmt));
  }
  __setDb(drizzle({ client, schema }));
  return { client, created, added };
}
