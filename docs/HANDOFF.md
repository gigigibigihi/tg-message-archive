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

## Что осталось (по порядку, подробности — `docs/deploy.md`)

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
