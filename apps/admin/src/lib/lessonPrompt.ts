import { LESSON_IMPORT_FORMAT } from '@omalingo/domain';

/** Example file shown on the import page and embedded in the AI prompt. */
export const EXAMPLE_FILE = JSON.stringify({
  format: LESSON_IMPORT_FORMAT,
  lessons: [{
    title: 'Hello!',
    objective: 'Поздороваться и попрощаться по-английски',
    exercises: [
      { type: 'multiple_choice', skill: 'vocabulary',
        prompt: { question: 'Как сказать «Привет» по-английски?', options: [{ id: 'a', text: 'Hello' }, { id: 'b', text: 'Goodbye' }, { id: 'c', text: 'Thank you' }] },
        answers: ['a'], explanation: 'Hello — универсальное приветствие.' },
      { type: 'listening_choice', skill: 'listening',
        prompt: { question: 'Послушайте и выберите перевод', audio_text: 'Good morning', audio_lang: 'en-US', options: [{ id: 'a', text: 'Спокойной ночи' }, { id: 'b', text: 'Доброе утро' }, { id: 'c', text: 'Добрый вечер' }] },
        answers: ['b'], explanation: 'Good morning — «доброе утро».' },
      { type: 'word_order', skill: 'grammar',
        prompt: { question: 'Соберите фразу «Меня зовут Том»', tokens: ['is', 'Tom', 'name', 'My'] },
        answers: ['My name is Tom'], explanation: 'Порядок слов: My name is Tom.' },
      { type: 'text_input', skill: 'writing',
        prompt: { question: 'Переведите на английский: «Привет!»', placeholder: 'Hello' },
        answers: ['Hello', 'Hi'], hint: 'Начинается на H', explanation: 'Подходят Hello или Hi.' },
    ],
  }],
}, null, 2);

/** Instruction for ChatGPT / Claude. The owner pastes it, then adds the topic of the lessons. */
export const AI_PROMPT = `Ты — методист курса английского языка уровня CEFR A1 для взрослых русскоговорящих учеников (приложение OMALINGO).
Составь уроки на тему, которую я напишу ниже, и верни ТОЛЬКО JSON без пояснений и без markdown, строго в формате примера.

Правила формата:
- "format" всегда "${LESSON_IMPORT_FORMAT}".
- В каждом уроке: "title" (2–120 символов, по-английски), "objective" (учебная цель по-русски, до 400 символов), "exercises" (от 5 до 10 заданий).
- Типы заданий ("type"): "multiple_choice", "listening_choice", "word_order", "text_input". Других типов и других полей не добавляй.
- "skill": одно из "vocabulary", "grammar", "listening", "reading", "writing".
- multiple_choice и listening_choice: 3–4 варианта в "prompt.options" с id "a", "b", "c", "d"; в "answers" — id правильного варианта. Ровно один правильный.
- listening_choice: в "prompt.audio_text" английская фраза, которую ученик услышит, "prompt.audio_lang": "en-US".
- word_order: в "prompt.tokens" слова фразы вперемешку; в "answers" правильная фраза ровно из этих слов, через пробел, с той же пунктуацией.
- text_input: в "answers" все правильные варианты (например, полная и сокращённая форма: "I am Anna", "I'm Anna"). Регистр и знаки препинания в конце не важны.
- "explanation" — короткое объяснение по-русски, "hint" — необязательная подсказка.
- Лексика и грамматика только уровня A1. Без имён реальных людей, брендов и спорных тем.

Перед ответом сам проверь: правильный ли ответ отмечен в каждом задании, нет ли второго подходящего варианта, нет ли ошибок в английском.

Пример:
${EXAMPLE_FILE}

Тема и количество уроков: `;
