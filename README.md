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
| `docs/` | Проектная документация |

## Быстрый старт (локально)

Требования: Node 22+, pnpm 10+, Docker, Supabase CLI.

```bash
pnpm install
supabase start                 # локальный Postgres/Auth в Docker
supabase db reset              # применить миграции и seed
cp .env.example .env           # заполнить значениями из `supabase status`
pnpm check                     # lint + typecheck + unit-тесты
pnpm test:integration          # сквозные проверки бэкенда
pnpm --filter mobile start     # Expo dev server
pnpm --filter admin dev        # админ-панель на http://localhost:3000
```
