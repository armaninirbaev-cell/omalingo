# DATABASE_SCHEMA

Источник истины — миграции в [`supabase/migrations`](../supabase/migrations). Postgres 17 (Supabase). Идентичность — `auth.users`; пароли хранит Supabase Auth.

## Таблицы
| Таблица | Назначение | Доступ клиента (RLS) |
|---|---|---|
| `languages` | Языки, статус `available / coming_soon / hidden` | чтение всем |
| `profiles` | locale интерфейса, часовой пояс, онбординг, активный язык | владелец: чтение; правка только `display_name, ui_locale, timezone, learning_goal, daily_goal_minutes` |
| `worlds` | 8 миров (фиксированный порядок) | чтение |
| `courses` → `levels` → `lessons` → `lesson_versions` → `exercises` | Учебная программа с версиями и статусами draft/review/published/archived | ученик: только published; персонал: всё; правка только черновиков редакторами |
| `exercise_keys` | Правильные ответы и объяснения | **ученикам недоступно**; editor/reviewer/admin |
| `language_profiles` | user × язык: CEFR (null = не оценён), источник CEFR, XP по языку, очки навыков | владелец: чтение |
| `lesson_attempts`, `exercise_attempts` | Попытки, ответы, результат | владелец: чтение |
| `user_lesson_progress` | Пройденные миссии, лучший результат | владелец: чтение |
| `avatars` | Единственный барс пользователя: имя, стадия, ассет (placeholder) | владелец: чтение, смена имени |
| `evolution_rules` | Пороги стадий (`is_placeholder = true`) | чтение |
| `wallets` | Балансы XP / Lingo / Tickets (CHECK ≥ 0) | владелец: чтение |
| `transactions` | Неизменяемый журнал начислений, уникальный `idempotency_key` | владелец: чтение; UPDATE запрещён триггером даже для service role |
| `economy_config` | Порог прохождения, XP за повтор (PROPOSED) | чтение |
| `streaks`, `daily_activity` | Серия и активность по **локальной дате пользователя** | владелец: чтение |
| `mission_defs`, `user_mission_claims` | Ежедневные задания и уникальные получения награды | чтение / владелец |
| `ai_config`, `ai_usage` | Выключатель AI, лимиты, учёт запросов/токенов/стоимости (без текстов) | чтение конфигурации / своё использование |
| `analytics_events` | События с версией схемы и псевдонимным id (salted SHA-256) | нет прямого доступа |
| `staff_roles`, `audit_logs` | RBAC персонала и журнал действий | свои роли / admin |
| `user_mistakes` | Ошибки ученика по заданиям (open/resolved), заполняется триггером на `exercise_attempts` | владелец: чтение |
| `review_sessions`, `review_answers` | Сессии повторения ошибок и ответы в них | владелец: чтение |
| `private.settings` | Соль для псевдонимизации | недоступно клиентам |

## Серверные операции (RPC, SECURITY DEFINER)
| Функция | Кто | Гарантии |
|---|---|---|
| `complete_onboarding`, `set_active_language` | ученик | язык должен быть `available` и иметь опубликованный курс; `set_active_language` требует пройденного онбординга, создаёт языковой профиль один раз (`added`), пишет `language_added`, не трогает XP/кошелёк |
| `get_journey`, `get_home` | ученик | собирают карту/главную; состояние замков вычисляется на сервере |
| `start_lesson(lesson, client_key)` | ученик | проверка открытия миссии; идемпотентно по `client_key` |
| `submit_answer` | ученик | проверка на сервере; первый ответ фиксируется |
| `complete_lesson` | ученик | блокировка строки (FOR UPDATE), однократная награда, streak, эволюция, аналитика — в одной транзакции |
| `claim_mission_reward` | ученик | проверка выполнения и уникальности за локальный день |
| `get_review_summary`, `start_review`, `submit_review_answer`, `complete_review` | ученик | только опубликованные/архивные версии, ответы проверяются на сервере, XP за повторение начисляется однократно (ключ `review:<id>:xp`), серия обновляется |
| `track_event` | все | только разрешённые клиентские события |
| `delete_my_account('DELETE')` | ученик | каскадное удаление, отзыв сессий, удаление обезличенной аналитики; автор в `audit_logs` обнуляется (000009) |
| `create_lesson`, `create_lesson_draft`, `submit_for_review` | content_editor/admin | аудит; новый урок получает CEFR курса |
| `import_lessons(level, lessons, source)` | content_editor/admin | уроки из файла как черновики, одной транзакцией; `source` = `ai_generated`/`manual`; аудит (000010) |
| `publish_lesson_version`, `return_to_draft` | reviewer/admin | проверка целостности (есть задания, у каждого есть ключ; speaking разрешён с 000011), архивирование прошлой версии, аудит |
| `create_course`, `update_course`, `create_level`, `update_level`, `move_level` | content_editor/admin | редактор меняет только черновики, администратор — всё; проверка названий; аудит |
| `set_course_status`, `set_level_status` | reviewer/admin (архив — admin) | нельзя опубликовать пустое, нельзя оставить опубликованный курс без уровней или доступный язык без курса; аудит |
| `set_language_status` | admin | `available` только при опубликованном курсе |
| `grant_staff_role` | owner | нельзя выдать роль себе |
| `analytics_summary` | admin/analyst | только агрегаты |
| `ai_reserve_request`, `ai_record_usage` | только service role (Edge Function) | дневной лимит, размер ввода, общий бюджет, выключатель |

## Как выдать первую роль владельца (локально/staging)
Роль нельзя выдать из приложения. Выполнить в SQL-консоли проекта:
```sql
insert into public.staff_roles(user_id, role)
select id, 'owner' from auth.users where email = '<email владельца>';
```

### Миграция 000011 — «Скажи вслух» (D34)
- `private.grade`: ветка `speaking`. Ответ `{mode:'voice', texts:[1..5]}` верен, если любой вариант после нормализации совпадает с принятым; `{mode:'typed', text}` — как `text_input`.
- `complete_lesson`: очки навыка speaking (VOICE) только за `speaking`-задания с `mode = 'voice'`.
- `publish_lesson_version`, `import_lessons`: speaking больше не запрещён; импорт требует `prompt.target_text` и `prompt.speech_lang`.
- В `exercise_attempts.answer` хранится только распознанный текст (как любой ответ ученика); аудио нигде не хранится. Удаляется вместе с аккаунтом.

### Миграции 000012–000013 — FIRST STEPS (D35)
- 000012: enum `cefr_level` + `Pre-A1`; `exercise_type` + single_choice, fill_gap, match, order, true_false, writing, word_builder, dictation, picture_choice (последние два — только для совместимости со схемой, не выдаются); `skill` + interaction, pronunciation, mediation. Значения enum не удаляются — изменение необратимо (одобрено владельцем).
- 000013: `external_id` у courses/levels/lessons/exercises; у `lesson_versions` — `content_version`, `content_sha256`, `content` (локализованные название, цель, словарь, грамматика, стили — без ответов), `mastery` (правило освоения); у `exercises` — `required`, `asset_ids`; у `exercise_keys` — `answer` (структурный ключ), `feedback` (ru/kk).
- `private.content_bundles` — канонический JSON урока целиком, только сервер. `public.content_imports` — журнал импорта (читают admin/content_editor/reviewer).
- `import_canonical_lesson(bundle, dry_run)` (admin/content_editor) и `rollback_content_import(import_id)`. Откат миграции: таблицы/колонки удаляются вручную, enum-значения остаются.
- 000014: `exercise_attempts.evidence` (text / transcript / text_fallback), `user_lesson_progress.mastered`; `private.grade_structured`, `private.open_matches`; `submit_answer` и `submit_review_answer` проверяют структурные ключи и возвращают объяснение на языке интерфейса (ru/kk); `complete_lesson` применяет правило освоения урока (`lesson_versions.mastery`) и возвращает `mastered`, `pending_skills`.
- 000016 (D39): `profiles.lesson_style`; `private.media_assets` (каталог медиа, расшифровки только на сервере), `private.attempt_reveals`; бакет Storage `lesson-media` (приватный) и политики: чтение — `private.can_read_media(name)`, загрузка — admin/content_editor, удаление — admin; `register_media_assets(jsonb)` (staff), `reveal_listening_text(attempt, exercise)`; `exercise_attempts.evidence` += `audio`; пересозданы `get_journey` (тестовый режим), `start_lesson` (введение, стиль, медиа, продолжение), `submit_answer`/`complete_lesson` (аудирование текстом = практика).
- 000017 (D40): `game_attempts`, `game_round_answers` (RLS: только свои); `start_game`, `submit_game_round`, `complete_game`, `lesson_has_game`; проверка игр в `private.grade_game_round` по `private.content_bundles`. Откат: удалить таблицы и функции 000016–000017, бакет — вручную после удаления файлов.
- 000018 (D41): `media_assets.lesson_external_id`, `video_external_id`; `private.can_read_media` выдаёт видео/обложки/субтитры урока, который ученик видит; `get_journey` добавляет к уроку список роликов (`videos`); `video_attempts`, `video_answers` (RLS: только свои, поле `subtitles` — с какими субтитрами ответили); `start_video`, `submit_video_answer`, `complete_video` (XP 0). Откат: удалить таблицы и функции 000018, вернуть `get_journey`/`can_read_media` из 000016.
- 000019 (D42): `private.assessments` (канон тестов, версии, статус draft/approved); `assessment_attempts`, `assessment_answers` (RLS: только свои; `is_correct` заполняется только при завершении; `review_status`, `reviewed_by`); `import_assessment` (сухой прогон, журнал в `content_imports`), `rollback_assessment_import`; `get_assessments`, `start_assessment` (продолжение незавершённой попытки), `submit_assessment_answer`, `finish_assessment`, `get_assessment_result`; `list_assessment_reviews`, `review_assessment_answer` (admin/content_editor/reviewer, не свои ответы, аудит). Откат: удалить таблицы и функции 000019.
- 000020 (D43): `private.can_read_media` — аудио читается и через `lesson_external_id` (звуки игр); `private.game_reveals(attempt_id, round_index)`; `public.reveal_game_text(p_attempt_id, p_round)` (только своя попытка Sound Hunter, возвращает расшифровку, записывает показ); `submit_game_round` пересоздана: `evidence = 'text_fallback'` берётся из записи показа на сервере. Откат: удалить `reveal_game_text` и `game_reveals`, вернуть функции из 000016/000017.
- 000021 (D44): `private.assessment_running(user)` (тест в процессе, последние 3 часа); `public.ai_lesson_context(p_lesson_id default null)` — только для своего открытого урока в видимом курсе, возвращает белый список полей вводной части (title, goal, vocabulary id+text, grammar explanation+examples), язык интерфейса, стиль и флаг идущего теста; только чтение. Откат: удалить обе функции.
- 000015: `courses.audience` (everyone/testers), `public.testers`, `is_tester()`, `set_tester(email, enabled)` (admin), `set_test_course(external_id)` (тестировщик); политики чтения курсов/уровней/уроков учитывают аудиторию; онбординг, смена языка, статусы курса/языка — только курсы для всех.
