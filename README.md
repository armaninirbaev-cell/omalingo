# OMALINGO

Международная образовательная RPG для изучения языков. **One account. One character. Multiple languages.**

Источник истины по продукту: [`OMALINGO_MASTER_SPEC.md`](OMALINGO_MASTER_SPEC.md). Правила разработки: [`CLAUDE.md`](CLAUDE.md). Текущий статус: [`PROJECT_STATUS.md`](PROJECT_STATUS.md).

## Состав репозитория

| Путь | Что это |
|---|---|
| `apps/mobile` | Мобильное приложение iOS/Android (React Native + Expo + TypeScript) |
| `apps/admin` | Веб-панель администратора (Next.js + TypeScript) |
| `packages/domain` | Общие типы, схемы валидации и чистые бизнес-правила (экономика, streak, эволюция) |
| `packages/design-tokens` | Дизайн-токены (цвета, отступы, типографика) для mobile и admin |
| `supabase/migrations` | SQL-миграции: таблицы, RLS, серверные функции (RPC) |
| `supabase/functions` | Edge Functions (AI-наставник) |
| `supabase/seed.sql` | Локальные тестовые данные (помечены как SEED) |
| `tests/integration` | Интеграционные тесты против локального Supabase |
| `tests/e2e` | Сквозные браузерные сценарии (веб-сборка приложения, админка) |
| `docs/` | Проектная документация |

## Быстрый старт (локально)

Требования: Node 22+, pnpm 10+, Docker, Supabase CLI 3.x, Google Chrome (для E2E).

```bash
pnpm install
supabase start                         # локальный Postgres/Auth в Docker
supabase db reset                      # миграции + seed (тестовый курс NOVA)
supabase status                        # публичные URL и ключи ЛОКАЛЬНОГО стека
cp .env.example apps/mobile/.env       # вписать EXPO_PUBLIC_* из `supabase status`
cp .env.example apps/admin/.env.local  # вписать NEXT_PUBLIC_* из `supabase status`

pnpm check                             # lint + typecheck + unit-тесты
printf 'AI_PROVIDER=mock\n' > supabase/functions/.env
supabase functions serve --env-file supabase/functions/.env   # AI в помеченном тестовом режиме
pnpm test:integration                  # 48 проверок бэкенда

pnpm --filter mobile start             # Expo dev server (Expo Go / симулятор / web)
pnpm --filter admin dev                # админ-панель http://localhost:3000
```

AI по умолчанию выключен (`ai_config.enabled = false`). Для локальной проверки тестового режима:
`update ai_config set enabled = true;` в SQL-консоли локальной базы.

Доступ в админку: выдать роль владельцу — см. [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md#как-выдать-первую-роль-владельца-локальноstaging).

## Документация
[PRODUCT_SPEC](docs/PRODUCT_SPEC.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [DATABASE_SCHEMA](docs/DATABASE_SCHEMA.md) · [DESIGN_SYSTEM](docs/DESIGN_SYSTEM.md) · [ROADMAP](docs/ROADMAP.md) · [DECISIONS](docs/DECISIONS.md) · [TEST_PLAN](docs/TEST_PLAN.md) · [SECURITY](docs/SECURITY.md) · [CONTENT_GUIDE](docs/CONTENT_GUIDE.md)
