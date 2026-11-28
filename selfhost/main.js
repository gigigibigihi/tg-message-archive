// Запуск бота на своём компьютере: npm run bot
// Сначала подменяем `sdk` для кода бота, потом грузим сам код.
import * as nodeModule from 'node:module';
import { resolveSync } from './hooks.mjs';

const m = /** @type {any} */ (nodeModule);
if (typeof m.registerHooks === 'function') m.registerHooks({ resolve: resolveSync });
else m.register('./hooks.mjs', import.meta.url);

const { start } = await import('./app.js');
await start();
