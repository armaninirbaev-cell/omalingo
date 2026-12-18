# ARCHITECTURE

Статус: PROPOSED в спецификации (§15), выбран и реализован для MVP. Версии зафиксированы в `pnpm-lock.yaml`.

## Компоненты
```
┌───────────────────────┐      ┌─────────────────────────┐
│ apps/mobile (Expo 58, │      │ apps/admin (Next.js 16) │
│ React Native 0.88)    │      │ staff only, SSR         │
└──────────┬────────────┘      └────────────┬────────────┘
           │ anon key + user JWT             │ anon key + staff JWT (cookies)
           ▼                                 ▼
┌──────────────────────────────────────────────────────────┐
│ Supabase                                                 │
│  Auth (email+password, recovery code)                    │
│  PostgreSQL: таблицы + RLS + SECURITY DEFINER RPC        │
│  Edge Function ai-tutor → AI provider (mock | openai)    │
└──────────────────────────────────────────────────────────┘
```

## Принципы
- **Сервер — источник истины.** Клиенты не пишут XP/кошелёк/прогресс/CEFR/роли напрямую: только RPC (`complete_lesson`, `claim_mission_reward`, …) — в транзакции, с проверкой владельца, идемпотентно.
- **Проверка ответов на сервере.** Правильные ответы лежат в `exercise_keys`, недоступной ученикам. Клиент получает только вопрос, после ответа — правильный ответ и объяснение.
- **Версионирование контента.** `lessons` — стабильная идентичность, `lesson_versions` — неизменяемые после публикации версии; начатая попытка доигрывается на своей версии.
- **Без секретов в клиенте.** В мобильном бандле только публичные URL и anon-ключ (защищены RLS). Ключ AI-провайдера — только в секретах Edge Function. Админка не использует service role.
- **Честность.** Тестовый контент, временный барс и тестовый режим AI помечены в UI.

## Структура
| Путь | Ответственность |
|---|---|
| `packages/domain` | Константы продукта (миры, стадии, CEFR), zod-схемы контрактов RPC, чистые правила (нормализация ответов, требования эволюции, миссии) |
| `packages/design-tokens` | Цвета, типографика, отступы, утилиты контраста WCAG |
| `apps/mobile/src/app` | Маршруты expo-router: `(auth)`, `onboarding`, `(tabs)` Home/Journey/Omarito AI/Missions/Profile, `lesson/[id]`, `settings` |
| `apps/mobile/src/features/lesson` | Машина состояний урока (чистая, протестирована) и рендер заданий |
| `apps/mobile/src/lib` | Supabase-клиент, типизированный API, ошибки |
| `apps/admin/src` | Server Components + Server Actions, `proxy.ts` обновляет сессию |
| `supabase/migrations` | Схема, RLS, RPC, справочные данные |
| `supabase/functions/ai-tutor` | AI-прокси: JWT → валидация → квота → провайдер с таймаутом → учёт расхода |
| `tests/integration` | Тесты бэкенда против локального Supabase |
| `tests/e2e` | Браузерные сквозные сценарии (веб-сборка приложения, админка) |

## Навигация мобильного приложения
Полная версия по спецификации: Home / Journey / AI / Shop / Profile. В MVP «Shop» заменён работающим разделом **Missions** (§13). Доступ к экранам охраняется `Stack.Protected`: не вошёл → auth; вошёл без онбординга → onboarding; иначе → вкладки.

## Мультиязычность
- Язык интерфейса (`profiles.ui_locale`: ru, en), изучаемый язык (`language_profiles.language_code`) и опорный язык курса (`courses.base_language_code`) — разные параметры.
- Все строки интерфейса — через i18next (`apps/mobile/src/i18n`), наборы ru/en проверяются на совпадение ключей тестом.

## Окружения
dev (локальный Supabase в Docker) → staging → production — отдельные проекты Supabase, создаются только с разрешения владельца. Конфигурация — `.env.example`.
