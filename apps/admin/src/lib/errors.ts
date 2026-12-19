/** Human-readable (Russian) messages for server error codes raised by content RPCs. */
const MESSAGES: Record<string, string> = {
  forbidden: 'Недостаточно прав для этого действия.',
  not_draft: 'Редактор может менять только черновик. Опубликованное меняет администратор.',
  invalid_title: 'Название должно быть от 2 до 120 символов.',
  invalid_objective: 'Учебная цель должна быть от 1 до 400 символов.',
  invalid_description: 'Описание должно быть не длиннее 500 символов.',
  invalid_transition: 'Такой переход статуса недопустим.',
  language_not_found: 'Язык не найден.',
  course_not_found: 'Курс не найден.',
  level_not_found: 'Уровень не найден.',
  course_has_no_published_content: 'Нельзя опубликовать пустой курс: нужен хотя бы один опубликованный уровень с опубликованным уроком.',
  level_has_no_published_lessons: 'Нельзя опубликовать уровень без опубликованных уроков.',
  course_needs_content: 'Нельзя снять последний опубликованный уровень у опубликованного курса.',
  language_needs_course: 'Язык доступен ученикам, а это его единственный курс. Сначала переведите язык в «скоро».',
  no_published_course: 'У языка нет опубликованного курса.',
  level_archived: 'Уровень в архиве: в него нельзя добавлять уроки.',
  invalid_source: 'Укажите, как созданы уроки.',
  invalid_import: 'Файл с уроками не прошёл проверку на сервере. Нажмите «Проверить», чтобы увидеть ошибки.',
  exercise_type_not_supported: 'Этот тип задания пока не поддерживается.',
  not_independent: 'Свой собственный ответ проверить нельзя: нужна независимая проверка.',
  review_not_pending: 'Этот ответ уже проверен.',
};

export function contentErrorMessage(raw: string | null | undefined): string {
  const msg = raw ?? '';
  const code = Object.keys(MESSAGES).find((k) => new RegExp(`\\b${k}\\b`).test(msg));
  return code ? MESSAGES[code]! : msg || 'Неизвестная ошибка';
}
