-- ============================================================================
-- SEED — LOCAL DEVELOPMENT / TEST CONTENT ONLY.
-- Written by the dev agent to exercise the product end-to-end. It has NOT been
-- reviewed by a methodologist and must not be presented as an approved course.
-- Course: English A1 (support language: Russian — OPEN decision, see DECISIONS.md).
-- ============================================================================

create or replace function pg_temp.seed_lesson(
  p_level uuid, p_order int, p_title text, p_objective text, p_xp int, p_coins int, p_exercises jsonb
) returns void language plpgsql as $$
declare v_lesson uuid; v_version uuid; ex jsonb; i int := 0; v_ex uuid;
begin
  insert into public.lessons(level_id, sort_order) values (p_level, p_order) returning id into v_lesson;
  insert into public.lesson_versions(lesson_id, version, title, objective, cefr, xp_reward, coin_reward, status, source, published_at)
  values (v_lesson, 1, p_title, p_objective, 'A1', p_xp, p_coins, 'published',
          'SEED: dev-agent test content, requires methodologist review', now())
  returning id into v_version;
  for ex in select * from jsonb_array_elements(p_exercises) loop
    i := i + 1;
    insert into public.exercises(lesson_version_id, sort_order, type, skill, prompt, hint)
    values (v_version, i, (ex->>'type')::public.exercise_type, (ex->>'skill')::public.skill, ex->'prompt', ex->>'hint')
    returning id into v_ex;
    insert into public.exercise_keys(exercise_id, accepted_answers, explanation)
    values (v_ex, ex->'answers', ex->>'explanation');
  end loop;
  update public.lessons set published_version_id = v_version where id = v_lesson;
end $$;

do $$
declare v_course uuid; v_l1 uuid; v_l2 uuid;
begin
  insert into public.courses(target_language_code, base_language_code, cefr, title, status, is_seed)
  values ('en', 'ru', 'A1', 'English A1 · NOVA (seed)', 'published', true) returning id into v_course;

  insert into public.levels(course_id, world_code, sort_order, title, description, status)
  values (v_course, 'NOVA', 1, 'NOVA I · First words', 'Greetings and introducing yourself', 'published') returning id into v_l1;
  insert into public.levels(course_id, world_code, sort_order, title, description, status)
  values (v_course, 'NOVA', 2, 'NOVA II · About me', 'Numbers, countries and simple questions', 'published') returning id into v_l2;

  perform pg_temp.seed_lesson(v_l1, 1, 'Hello!', 'Поздороваться и попрощаться по-английски', 10, 5, $j$[
    {"type":"multiple_choice","skill":"vocabulary",
     "prompt":{"question":"Как сказать «Привет» по-английски?","options":[{"id":"a","text":"Hello"},{"id":"b","text":"Goodbye"},{"id":"c","text":"Thank you"}]},
     "answers":["a"],"explanation":"Hello — универсальное приветствие."},
    {"type":"listening_choice","skill":"listening",
     "prompt":{"question":"Послушайте и выберите перевод","audio_text":"Good morning","audio_lang":"en-US","options":[{"id":"a","text":"Спокойной ночи"},{"id":"b","text":"Доброе утро"},{"id":"c","text":"Добрый вечер"}]},
     "answers":["b"],"explanation":"Good morning — «доброе утро»."},
    {"type":"multiple_choice","skill":"vocabulary",
     "prompt":{"question":"Что значит «Goodbye»?","options":[{"id":"a","text":"Здравствуйте"},{"id":"b","text":"Пожалуйста"},{"id":"c","text":"До свидания"}]},
     "answers":["c"],"explanation":"Goodbye — «до свидания»."},
    {"type":"text_input","skill":"writing",
     "prompt":{"question":"Переведите на английский: «Привет!»","placeholder":"Hello"},
     "answers":["Hello","Hi","Hey"],"hint":"Начинается на H","explanation":"Подходят Hello, Hi или Hey."}
  ]$j$);

  perform pg_temp.seed_lesson(v_l1, 2, 'My name is…', 'Представиться и спросить имя', 10, 5, $j$[
    {"type":"multiple_choice","skill":"grammar",
     "prompt":{"question":"Выберите правильный вариант: «My ___ is Anna»","options":[{"id":"a","text":"name"},{"id":"b","text":"names"},{"id":"c","text":"am"}]},
     "answers":["a"],"explanation":"My name is … — «Меня зовут …»."},
    {"type":"word_order","skill":"grammar",
     "prompt":{"question":"Соберите фразу «Меня зовут Том»","tokens":["is","Tom","name","My"]},
     "answers":["My name is Tom"],"explanation":"Порядок: My name is Tom."},
    {"type":"listening_choice","skill":"listening",
     "prompt":{"question":"Послушайте и выберите перевод","audio_text":"What is your name?","audio_lang":"en-US","options":[{"id":"a","text":"Как тебя зовут?"},{"id":"b","text":"Откуда ты?"},{"id":"c","text":"Сколько тебе лет?"}]},
     "answers":["a"],"explanation":"What is your name? — «Как тебя зовут?»."},
    {"type":"text_input","skill":"writing",
     "prompt":{"question":"Переведите: «Я Анна»","placeholder":"I am …"},
     "answers":["I am Anna","I'm Anna"],"explanation":"I am Anna или сокращённо I'm Anna."}
  ]$j$);

  perform pg_temp.seed_lesson(v_l1, 3, 'Nice to meet you', 'Вежливые фразы при знакомстве', 12, 6, $j$[
    {"type":"multiple_choice","skill":"vocabulary",
     "prompt":{"question":"«Nice to meet you» означает…","options":[{"id":"a","text":"Приятно познакомиться"},{"id":"b","text":"Увидимся позже"},{"id":"c","text":"Как дела?"}]},
     "answers":["a"],"explanation":"Nice to meet you — «приятно познакомиться»."},
    {"type":"multiple_choice","skill":"reading",
     "prompt":{"question":"Как ответить на «How are you?»","options":[{"id":"a","text":"I'm fine, thank you"},{"id":"b","text":"My name is Tom"},{"id":"c","text":"Goodbye"}]},
     "answers":["a"],"explanation":"I'm fine, thank you — «у меня всё хорошо, спасибо»."},
    {"type":"word_order","skill":"grammar",
     "prompt":{"question":"Соберите фразу «Как дела?»","tokens":["you","are","How"]},
     "answers":["How are you"],"explanation":"How are you?"},
    {"type":"listening_choice","skill":"listening",
     "prompt":{"question":"Послушайте и выберите перевод","audio_text":"Thank you","audio_lang":"en-US","options":[{"id":"a","text":"Пожалуйста"},{"id":"b","text":"Извините"},{"id":"c","text":"Спасибо"}]},
     "answers":["c"],"explanation":"Thank you — «спасибо»."},
    {"type":"text_input","skill":"writing",
     "prompt":{"question":"Переведите: «Спасибо»","placeholder":"Thank …"},
     "answers":["Thank you","Thanks"],"explanation":"Thank you или Thanks."}
  ]$j$);

  perform pg_temp.seed_lesson(v_l2, 1, 'Numbers 1–5', 'Считать от одного до пяти', 10, 5, $j$[
    {"type":"multiple_choice","skill":"vocabulary",
     "prompt":{"question":"Как будет «три»?","options":[{"id":"a","text":"two"},{"id":"b","text":"three"},{"id":"c","text":"five"}]},
     "answers":["b"],"explanation":"three — три."},
    {"type":"listening_choice","skill":"listening",
     "prompt":{"question":"Послушайте и выберите число","audio_text":"four","audio_lang":"en-US","options":[{"id":"a","text":"4"},{"id":"b","text":"5"},{"id":"c","text":"2"}]},
     "answers":["a"],"explanation":"four — четыре."},
    {"type":"text_input","skill":"writing",
     "prompt":{"question":"Напишите по-английски: 1","placeholder":"one"},
     "answers":["one"],"explanation":"1 — one."},
    {"type":"multiple_choice","skill":"vocabulary",
     "prompt":{"question":"«five» — это…","options":[{"id":"a","text":"3"},{"id":"b","text":"4"},{"id":"c","text":"5"}]},
     "answers":["c"],"explanation":"five — пять."}
  ]$j$);

  perform pg_temp.seed_lesson(v_l2, 2, 'Where are you from?', 'Сказать, откуда вы', 12, 6, $j$[
    {"type":"multiple_choice","skill":"grammar",
     "prompt":{"question":"«I ___ from Kazakhstan»","options":[{"id":"a","text":"is"},{"id":"b","text":"am"},{"id":"c","text":"are"}]},
     "answers":["b"],"explanation":"С I используется am: I am from…"},
    {"type":"word_order","skill":"grammar",
     "prompt":{"question":"Соберите вопрос «Откуда ты?»","tokens":["from","are","Where","you"]},
     "answers":["Where are you from"],"explanation":"Where are you from?"},
    {"type":"listening_choice","skill":"listening",
     "prompt":{"question":"Послушайте и выберите перевод","audio_text":"I am from Brazil","audio_lang":"en-US","options":[{"id":"a","text":"Я живу в Бразилии"},{"id":"b","text":"Я из Бразилии"},{"id":"c","text":"Я еду в Бразилию"}]},
     "answers":["b"],"explanation":"I am from Brazil — «Я из Бразилии»."},
    {"type":"text_input","skill":"writing",
     "prompt":{"question":"Переведите: «Я из Казахстана»","placeholder":"I am from …"},
     "answers":["I am from Kazakhstan","I'm from Kazakhstan"],"explanation":"I am from Kazakhstan."}
  ]$j$);
end $$;
