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

## ▶ ТЕКУЩАЯ РАБОТА (29.11.2026): бот на Vercel + Turso — круглосуточно, без своего компьютера

Владелец хочет, чтобы бот работал **и при выключенном компьютере**, а Serverless всё ещё в листе
ожидания. Решение владельца: бесплатный облачный сервер — **Vercel** (функция + Mini App) и
**Turso** (облачный SQLite через интеграцию Vercel Marketplace). Вход в оба — через GitHub, без карты.
Код бота (`tgcloud/`) не меняется; `sdk` подставляет наш рантайм `selfhost/`.

**Как устроено:**
- `selfhost/vercel/function.js` — одна функция на `/api/*`: `POST /api/telegram` — вебхук (секрет
  в заголовке `X-Telegram-Bot-Api-Secret-Token`, выводится из токена), `POST /api/<имя>` —
  endpoints Mini App (подпись initData), `GET /api/setup` — страница состояния по-русски; если
  вебхук не на этом адресе — ставит вебхук, кнопку «Открыть», адрес Mini App, описание, команды.
  Схема базы сверяется при холодном старте по отпечатку (`schema_hash` в meta).
- `scripts/build-vercel.mjs` (`npm run vercel-build`, его зовёт `vercel.json`) — Build Output API v3:
  `static/` (dist с меткой selfhost), `functions/api/main.func` (всё одним пакетом, libsql по HTTPS),
  `config.json` (маршруты и заголовки безопасности). На продакшен-сборке сразу вызывает `setup()`.
  `--local-db` — сборка для проверки на своём компьютере (база-файл).
- Переменные проекта Vercel: `BOT_TOKEN` (вводит владелец), `TURSO_DATABASE_URL` +
  `TURSO_AUTH_TOKEN` (ставит интеграция Turso; с префиксом тоже находятся), `OPERATOR_ID` — по желанию.
- Продакшен-ветка Vercel — `main`.

**Проверено:** собранная функция против поддельного Bot API — вебхук ставится, чужой секрет → 401,
подключение / сообщение / удаление → уведомления, Mini App (`/api/feed`) отдаёт архив, повторный
апдейт не дублируется; тесты `tests/vercel.test.ts`, `tests/selfhost.test.ts`.

**Шаги владельца — одна ссылка** (кнопка «Deploy with Vercel» в README):
1. Открыть ссылку → **Continue with GitHub** (вход и разрешение Vercel для GitHub).
2. **Create** — Vercel создаст в GitHub владельца копию `message-keeper` (дальше код живёт там:
   пуш в её `main` = новый деплой).
3. **Turso** — принять и создать базу (бесплатно).
4. Поле `BOT_TOKEN` — вставить токен (@BotFather → Open → Scip → Copy) → **Deploy**.
5. Проверить `https://<проект>.vercel.app/api/setup` → «✅ Хранитель сообщений работает»
   (адрес проекта виден в Vercel и в GitHub: `gh api repos/<логин>/message-keeper/deployments`).
6. @BotFather → Bot Settings → Configure Mini App → `https://<проект>.vercel.app/` (для ссылок
   `?startapp` из уведомлений; ИИ-ассистент может сделать это в Telegram Web).
7. Telegram: Настройки → Аккаунт → Автоматизация чатов → бот Scip (владелец, проще с телефона).

Ссылка установки:
https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fgigigibigihi%2Ftg-message-archive&project-name=message-keeper&repository-name=message-keeper&env=BOT_TOKEN&envDescription=%D0%A2%D0%BE%D0%BA%D0%B5%D0%BD%20%D0%B1%D0%BE%D1%82%D0%B0%3A%20%40BotFather%20%E2%86%92%20Open%20%E2%86%92%20%D0%B1%D0%BE%D1%82%20%E2%86%92%20Copy&envLink=https%3A%2F%2Ft.me%2FBotFather&products=%255B%257B%2522type%2522%253A%2522integration%2522%252C%2522protocol%2522%253A%2522storage%2522%252C%2522productSlug%2522%253A%2522database%2522%252C%2522integrationSlug%2522%253A%2522tursocloud%2522%257D%255D

Важно: пока бот на Vercel, `npm run bot` на компьютере не запускать — он сам откажется (видит
вебхук); перехват только с `MK_TAKE_OVER=1`.

Запасной вариант «на своём компьютере» (`npm run bot`, туннель cloudflared) остаётся рабочим —
подробности в истории этого файла (коммит 40c40a7). Если позже придёт доступ к Serverless — шаги
ниже; данные из Turso туда сами не переедут.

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
