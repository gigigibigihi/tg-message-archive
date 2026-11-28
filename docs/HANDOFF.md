# Заметка для продолжения работы

Этот файл — чтобы продолжить настройку бота на другом компьютере (или в новой сессии ИИ-ассистента)
без потери контекста. Токенов и личных данных здесь нет и быть не должно: репозиторий публичный.

## Что это

Форк [dendy142/tg-message-archive](https://github.com/dendy142/tg-message-archive) — Telegram-бот
и Mini App, которые сохраняют удалённые и изменённые сообщения в личных чатах. Работает бесплатно
на Telegram Serverless, выкладка — через GitHub Actions этого форка. Бот — для себя и пары друзей:
каждый подключает его к своему аккаунту и видит только свои данные.

## Что решили

- **Название** нейтральное: «Хранитель сообщений» (ru) / «Message Keeper» (en).
- **Стиль Mini App** — фиолетовый акцент с градиентом вместо цвета кнопок темы Telegram; фон и
  текст по-прежнему из темы, светлая и тёмная работают. Всё в `web/src/theme.css` (переменные
  `--brand*`).
- **Описание профиля бота** (карточка бота и экран до /start) ставит деплой сам: команда
  `{"setProfile": true}` в `tgcloud/lib/admin.js`, тексты — в `PROFILE` там же.
- Деплой — **через GitHub Actions** (не с компьютера): токен хранится только в секретах GitHub.

## Что сделано

- [x] Форк создан, правки оформления и названия внесены, тест на `setProfile` добавлен.
- [x] Исправлен линтер на Windows (`eslint.config.js`: `fileURLToPath` вместо `URL.pathname`).
- [x] В BotFather у бота уже включён **Secretary Mode** — так теперь называется Business Mode
  (документация: core.telegram.org/bots/features#secretary-bots). Шаг 1 ниже сделан.

## Блокер на 28.11.2026: Serverless в листе ожидания

В приложении BotFather (кнопка «Open» в чате с ним) → бот → **Serverless** написано
«You're on the waitlist» — доступ Telegram выдаёт постепенно и пришлёт уведомление. Без Serverless
этот проект как есть не выложить: код, база и Mini App живут именно там. Как только доступ
придёт — продолжать с шага 2. Альтернатива на время ожидания — свой рантайм вместо платформы
(сервер на Node, который реализует `sdk` поверх настоящего Bot API и базы), решение за владельцем.

## ▶ ТЕКУЩАЯ РАБОТА (пауза 29.11.2026): свой рантайм `selfhost/`, ветка `selfhost/runtime`

Владелец решил **не ждать Serverless** и запустить бота на своём компьютере (сторонние хостинги
не нужны). Пишется свой рантайм: тот же код из `tgcloud/` без изменений логики, но вместо платформы.
Работа остановлена на середине по просьбе владельца (слабый ноутбук) — продолжить на домашнем ПК.

**Как устроено** (всё в `selfhost/`, запуск — `npm run bot`):
- `main.js` — подменяет `sdk` через хуки загрузчика Node (`hooks.mjs`: `registerHooks`, на старых
  Node — `register`) и запускает `app.js`.
- `sdk.js` — корневой `sdk`: `db` и `fetch` из `sdk-shim/` (Drizzle + libsql), `api` — настоящий.
- `api.js` — Bot API через fetch: ответ без обёртки, `BotApiError`, `InputFile` на любой глубине →
  multipart (верхний уровень — поле формы, вложенный — `attach://`), `getFileContent`/`getFileStream`,
  повтор при 429, `sendRichMessage` 404 → 400 (код сам переходит на HTML). Токен в логи не попадает.
- `db.js` — SQLite-файл; таблицы/индексы из `tgcloud/schema.js` (`tableDdl` из `sdk-shim/testdb.js`),
  новые колонки добавляет `ALTER TABLE` (`columnDdl` вынесен в `sdk-shim/testdb.js`).
- `runtime.js` — `handlers/<тип>(payload, { update })` и `endpoints/<имя>(input, { initData })`.
- `poller.js` — long polling `getUpdates` (адрес снаружи не нужен), по порядку, 3 попытки.
- `initdata.js` — проверка подписи initData Mini App (HMAC «WebAppData»).
- `server.js` — `127.0.0.1:8787`: `dist/` + `POST /api/<имя>`; в index.html вставляет
  `<meta name="app-runtime" content="selfhost">`, по ней `web/src/api.ts` ходит в `/api` сам
  (заголовок `X-Telegram-Init-Data`), а не через `Serverless.call`.
- `tunnel.js` — https для Mini App через быстрый туннель Cloudflare (`cloudflared`, без регистрации):
  адрес `*.trycloudflare.com` меняется при перезапуске — бот сам пишет его в `app_url` и кнопку меню.
  `isAppUrl` в `tgcloud/lib/links.js` теперь принимает и `*.trycloudflare.com`.
- `app.js` — данные и токен вне репозитория: `%LOCALAPPDATA%\MessageKeeper\` (`config.json`,
  `bot.db`); токен спрашивается в терминале без эха и проверяется `getMe`; ставит описание бота,
  команды, адрес Mini App; без `cloudflared` бот работает, только без Mini App.

**Сделано:** весь код выше + `tests/selfhost.test.ts`, скрипт `npm run bot`, `selfhost/` добавлен в
eslint (node globals) и в `tsconfig.json`.

**Не проверено — начать отсюда:**
1. `npm ci`, затем `npm run lint`, `npm run typecheck`, `npx vitest run tests/selfhost.test.ts`,
   потом весь `npm test` — починить, что упадёт (на ноутбуке прогон не успел закончиться).
2. `npm run build` (нужен `dist/` для Mini App).
3. **Спросить владельца** разрешение скачать `cloudflared` (официальный релиз
   github.com/cloudflare/cloudflared, `cloudflared-windows-amd64.exe`, назвать размер) и положить
   его в `%LOCALAPPDATA%\MessageKeeper\cloudflared.exe`. Без него — бот без Mini App.
4. Запустить `npm run bot` во вкладке терминала: владелец сам вставляет токен бота (ИИ-ассистент
   токены не вводит). Токен: BotFather → Open → Scip → Copy.
5. Проверить вживую: /start боту, сообщение со второго аккаунта → удалить → пришло уведомление;
   кнопка «Открыть» открывает Mini App.
6. Подключить бота: Telegram → Настройки → Аккаунт → Автоматизация чатов → бот Scip
   (делает владелец, проще с телефона).
7. По желанию — автозапуск при входе в Windows (Планировщик заданий), только с согласия владельца.
8. Когда придёт доступ к Serverless — переезд на платформу по шагам ниже (данные из `bot.db` туда
   сами не переедут).

Пока компьютер выключен, Telegram хранит апдейты до суток — после запуска бот их догонит.

## Что осталось для Serverless (по порядку, подробности — `docs/deploy.md`)

1. ~~@BotFather → бот → **Bot Settings → Business Mode** → включить.~~ Уже включено (Secretary Mode).
2. Приложение BotFather («Open» в чате с ним) → Scip → **Serverless → Enable**, затем
   **CLI Access → Access token** — скопировать.
3. ~~В форке включить Actions.~~ Уже включены; ветка `style/message-keeper` влита в `main`,
   CI на `main` зелёный (lint, typecheck, тесты, сборка, e2e).
4. Токен в секрет и сразу деплой — одна команда в PowerShell (нужен `gh`, вошедший в GitHub);
   она спросит секрет, вставить токен из шага 2 (ИИ-ассистент токен не вводит — это делает владелец):

   ```powershell
   gh secret set TGCLOUD_TOKEN -R gigigibigihi/tg-message-archive; if ($?) { gh workflow run "Deploy to Telegram Serverless" -R gigigibigihi/tg-message-archive }
   ```
5. Дождаться зелёного запуска: Actions → Deploy to Telegram Serverless.
6. @BotFather → **Bot Settings → Configure Mini App** → адрес `https://app<цифры>.tgcloud.ai/`
   (цифры — начало токена до двоеточия; адрес печатает деплой в строке `Static:`).
7. Telegram: **Настройки → Аккаунт → Автоматизация чатов** → добавить бота.
8. По желанию: `/id` боту → переменная репозитория `OPERATOR_ID` → деплой ещё раз.

## Как продолжить на другом компьютере

```powershell
git clone https://github.com/<ваш-логин>/tg-message-archive.git
cd tg-message-archive
npm ci
```

Дальше открыть эту папку в Claude Code и попросить: «прочитай docs/HANDOFF.md и продолжай».

На Windows с длинными путями git может падать с `Filename too long` — помогает
`git config --global core.longpaths true` перед клоном.
