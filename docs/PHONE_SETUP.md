# Запуск на телефоне (тестовая сборка, не публикация)

Цель: владелец продукта открывает приложение на своём телефоне. Это **не** публикация в магазины.

## Что нужно от владельца
1. Бесплатный проект Supabase (`omalingo-dev`, тариф Free). Пароль базы хранится только у владельца.
2. Android: бесплатный аккаунт Expo. iPhone: Expo Go с поддержкой SDK 58 **или** Apple Developer Program ($99/год, только с согласия владельца).

Секреты (пароль базы, service role key, токены) **никогда** не вставляются в чат и не коммитятся.
Публичные значения (URL проекта и anon/publishable key) защищены RLS и попадают в приложение.

## Шаги (выполняются на Mac владельца, вход в аккаунты — в браузере)
```bash
# 1. Сервер: схема, справочники и SEED-уроки
supabase login                       # браузер
supabase link --project-ref <ref>    # ref из адреса проекта; пароль базы вводит владелец
supabase db push --include-seed      # миграции 000001–000008 + supabase/seed.sql (тестовые уроки, помечены SEED)
supabase config push                 # настройки входа из supabase/config.jsonc (шаблон письма с кодом восстановления)

# 2. Публичные настройки приложения (Project Settings → API в панели Supabase)
#    EAS environment "preview": EXPO_PUBLIC_SUPABASE_URL и EXPO_PUBLIC_SUPABASE_ANON_KEY (visibility: plaintext)
cd apps/mobile
npx eas-cli login                    # браузер
npx eas-cli init                     # привязка проекта к аккаунту Expo
npx eas-cli env:create --environment preview --name EXPO_PUBLIC_SUPABASE_URL --value <url> --visibility plaintext
npx eas-cli env:create --environment preview --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value <anon key> --visibility plaintext

# 3. Android: APK для установки напрямую (бесплатный план EAS)
npx eas-cli build --platform android --profile preview
# По готовности EAS даёт ссылку и QR-код: открыть на телефоне, разрешить установку, запустить OMALINGO.
```

## Проверено 19.12.2026 (iPhone владельца)
- Expo Go из App Store открыл приложение (SDK 58) по QR-коду из `npx expo start` в одной сети Wi-Fi.
- Обязательно войти в один и тот же аккаунт Expo **и на Mac (`npx expo login`), и в Expo Go на iPhone**, иначе — белый экран.
- Сервер: `supabase db push --include-seed` в бесплатный проект владельца прошёл без ошибок (миграции 000001–000008). `supabase config push` не выполнялся: настройки входа проекта остались по умолчанию (подтверждение e-mail включено).
- Ограничение: приложение открывается, только пока на Mac запущен `expo start`. Независимая установка — после решения по Apple Developer Program.

## Настройки входа на хостинге (меняет владелец или с его согласия)
- Authentication → Emails → «Confirm signup»: вставить содержимое `supabase/templates/confirmation.html` (код `{{ .Token }}`), тогда в письме приходит код для экрана подтверждения. **Проверено 19.12.2026: на бесплатном тарифе со стандартной почтой Supabase это запрещено** (Management API: `entitlement_required`). Нужен свой SMTP (например, Resend) или платный тариф — решение владельца, OPEN.
- Authentication → URL Configuration → Site URL: адрес, куда ведёт ссылка из письма (по умолчанию localhost — на телефоне не открывается, но почта при этом всё равно подтверждается).

## Текущее состояние хостингового dev-проекта (19.12.2026, с согласия владельца)
- Подтверждение e-mail **отключено** (`mailer_autoconfirm = true`, через Management API, другие настройки входа не менялись). Только для тестового проекта; перед staging/production включить обратно и подключить SMTP с письмом-кодом.
- Omarito AI в **тестовом режиме**: секрет `AI_PROVIDER=mock`, развёрнута функция `ai-tutor`, `ai_config.enabled = true`, бюджет платного ИИ = 0. Ответы помечены «[ТЕСТОВЫЙ РЕЖИМ]», OpenAI не подключён.

## Решения по умолчанию для dev-проекта (обратимые)
- Идентификатор приложения `com.omalingo.dev` — только для тестовых сборок. Идентификатор для магазинов — OPEN (владелец).
- Подтверждение e-mail при регистрации: в `config.jsonc` выключено (как локально). Для staging/production включить; приложение уже показывает «Проверьте почту», если сессии после регистрации нет.
- AI-наставник по умолчанию выключен (`ai_config.enabled = false`); в хостинговом dev-проекте включён только mock-режим (см. выше). Реальный провайдер — после решения владельца.

## Админ-панель
Локально: `pnpm --filter admin dev` с `NEXT_PUBLIC_SUPABASE_*` из того же проекта. Первую роль owner выдаёт владелец (см. DATABASE_SCHEMA.md → «Как выдать первую роль владельца»). Публичный хостинг админки — только после согласования.

## Как подключить настоящий ИИ для Omarito (Claude Haiku, D33)
Всё платное — только с согласия владельца. Ключ никогда не отправляется в чат и не хранится в репозитории или приложении.
1. Владелец создаёт аккаунт в Claude Console (platform.claude.com — это отдельный аккаунт от claude.ai), пополняет баланс и ставит **месячный лимит расходов** (например, $10).
2. Создаёт API-ключ и сам вводит его на Mac (ввод скрыт, ключ не попадает в историю):
   `cd ~/omalingo && read -s KEY && ~/.local/bin/supabase secrets set ANTHROPIC_API_KEY="$KEY" && unset KEY`
3. Остальное настраивается без ключа:
   `supabase secrets set AI_PROVIDER=anthropic ANTHROPIC_MODEL=claude-haiku-5-5 AI_PRICE_IN_PER_MTOK_MICROS=100000 AI_PRICE_OUT_PER_MTOK_MICROS=500000`,
   `supabase functions deploy ai-tutor`, затем дневной бюджет в `ai_config.global_daily_budget_micros` (например, 330000 = $0.33 в день ≈ $10 в месяц).
4. Откат: `supabase secrets set AI_PROVIDER=mock` — снова тестовый режим.

Проверено: типы вызова SDK (`@anthropic-ai/sdk` 1.23.0, `tsc --strict`), модульные тесты провайдера с подставным клиентом. Локальный запуск функции в этой среде разработки не загружает npm-пакет (сертификат прокси песочницы), поэтому загрузку функции проверяем развёртыванием на Mac.

## Задания «Скажи вслух» на iPhone (D34)
В **Expo Go** микрофона в этих заданиях нет: приложение честно пишет об этом и предлагает ввести фразу текстом. Для микрофона нужна собственная сборка приложения (development build), потому что модуль распознавания речи не входит в Expo Go.

Вариант без оплаты (рекомендуемый для проверки):
1. Установить **Xcode** из App Store на Mac (бесплатно, ~15 ГБ) и один раз открыть его, принять лицензию.
2. Xcode → Settings → Accounts → добавить свой Apple ID (бесплатный «Personal Team»).
3. На iPhone: Настройки → Конфиденциальность и безопасность → **Режим разработчика** → включить (телефон перезагрузится). Подключить iPhone к Mac кабелем, нажать «Доверять».
4. В Терминале: `cd ~/omalingo/apps/mobile && npx expo run:ios --device` и выбрать свой iPhone. Сборка ~10–20 минут.
5. На iPhone: Настройки → Основные → VPN и управление устройством → доверять своему Apple ID.

Ограничение бесплатной подписи: приложение работает **7 дней**, потом нужно повторить шаг 4. Платный Apple Developer ($99/год) — только по решению владельца (он же нужен для TestFlight и App Store).

Распознавание без интернета должно поддерживаться для языка: на iPhone — Настройки → Основные → Клавиатура → Диктовка (язык English). Если недоступно, приложение предложит ответ текстом.
