#!/usr/bin/env bash
# OMALINGO — обновить ТЕСТОВЫЙ сервер (ваш бесплатный dev-проект Supabase) и открыть себе все 20 уроков FIRST STEPS (с видео, играми и тестами).
# Что делает: 1) берёт свежий код ветки mvp/foundation; 2) применяет новые миграции базы (supabase db push);
# 3) загружает 20 уроков FIRST STEPS черновиками, аудио, видео и картинки в закрытое хранилище, публикует уроки (по умолчанию все 20)
#    в курсе «только для тестировщиков» и делает ваш аккаунт тестировщиком. Обычные ученики ничего не увидят.
# Пароль вводится скрыто и никуда не сохраняется. Запуск: bash scripts/first-steps-test.sh
set -euo pipefail
cd "$(dirname "$0")/.."
# Root package scripts call `pnpm` by name: make the local install visible to them too.
export PATH="$HOME/.local/bin:/usr/local/bin:$PATH"
PNPM="${PNPM:-$HOME/.local/bin/pnpm}"
SUPA="${SUPA:-$HOME/.local/bin/supabase}"
LESSON="${LESSON:-}"   # пусто = все 20 уроков; или список через запятую

echo "== 1/3 Код: ветка mvp/foundation"
git fetch origin mvp/foundation
git checkout mvp/foundation
git pull --ff-only origin mvp/foundation
"$PNPM" install

echo "== 2/3 База тестового сервера: новые миграции. На вопрос «Do you want to push these migrations?» выберите Yes (по умолчанию стоит No) и нажмите Enter"
"$SUPA" db push --remote

echo "== 3/3 Уроки, аудио и доступ тестировщика"
val() { grep -h "^$1=" apps/mobile/.env.local apps/mobile/.env 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"' || true; }
URL="$(val EXPO_PUBLIC_SUPABASE_URL)"
ANON="$(val EXPO_PUBLIC_SUPABASE_ANON_KEY)"
[ -n "$URL" ] || read -r -p "Адрес проекта Supabase (https://….supabase.co): " URL
[ -n "$ANON" ] || read -r -p "Публичный anon key проекта: " ANON
read -r -p "Почта вашего аккаунта в OMALINGO (владелец): " EMAIL
read -r -s -p "Пароль от этого аккаунта (символы не видны): " PASS; echo
OMALINGO_SUPABASE_URL="$URL" OMALINGO_SUPABASE_ANON_KEY="$ANON" OMALINGO_STAFF_EMAIL="$EMAIL" OMALINGO_STAFF_PASSWORD="$PASS" \
  "$PNPM" -s content:test-setup -- ${LESSON:+--lesson "$LESSON"} --tester "$EMAIL"
unset PASS
echo "Готово (Done). В приложении: Профиль → Настройки → «Включить тестовый курс», на карте откроются все 20 уроков, 4 видео, игры и тесты модулей."
