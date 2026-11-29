// Код бота на своём компьютере: модули из папок tgcloud/handlers и tgcloud/endpoints.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRuntime } from './dispatch.js';

const ROOT = new URL('../tgcloud/', import.meta.url);
/** @param {string} dir */
const loaders = (dir) => Object.fromEntries(readdirSync(fileURLToPath(new URL(dir, ROOT)))
  .filter((f) => f.endsWith('.js'))
  .map((f) => [`${dir}${f}`, () => import(new URL(`${dir}${f}`, ROOT).href)]));

export const { HANDLERS, ENDPOINTS, dispatchUpdate, callEndpoint } = createRuntime({
  handlers: loaders('handlers/'),
  endpoints: loaders('endpoints/'),
});
