'use server';

import { LESSON_SOURCES, validateLessonImport, type LessonSource } from '@omalingo/domain';
import { revalidatePath } from 'next/cache';

import { requireUser } from '@/lib/auth';
import { contentErrorMessage } from '@/lib/errors';

export interface ImportState {
  status: 'idle' | 'invalid' | 'checked' | 'imported' | 'error';
  messages: string[];
  lessonIds?: string[];
}

const MAX_BYTES = 1_000_000;

async function readFileText(form: FormData): Promise<string> {
  const file = form.get('file');
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_BYTES) throw new Error('file_too_large');
    return file.text();
  }
  return String(form.get('json') ?? '');
}

export async function importLessons(_prev: ImportState, form: FormData): Promise<ImportState> {
  const { supabase } = await requireUser();
  let raw: string;
  try {
    raw = await readFileText(form);
  } catch {
    return { status: 'invalid', messages: ['Файл больше 1 МБ. Разбейте уроки на несколько файлов.'] };
  }
  if (!raw.trim()) return { status: 'invalid', messages: ['Выберите файл или вставьте JSON.'] };

  const result = validateLessonImport(raw);
  if (!result.ok) return { status: 'invalid', messages: result.errors };

  const summary = `${result.lessons.length} урок(ов), ${result.exerciseCount} заданий`;
  if (form.get('mode') !== 'import') {
    return { status: 'checked', messages: [`Ошибок нет: ${summary}. Можно импортировать.`] };
  }

  const levelId = String(form.get('level_id') ?? '');
  const source = String(form.get('source') ?? '') as LessonSource;
  if (!levelId) return { status: 'invalid', messages: ['Выберите уровень, куда добавить уроки.'] };
  if (!LESSON_SOURCES.includes(source)) return { status: 'invalid', messages: ['Укажите, как созданы уроки.'] };

  const { data, error } = await supabase.rpc('import_lessons', { p_level_id: levelId, p_lessons: result.lessons, p_source: source });
  if (error) return { status: 'error', messages: [contentErrorMessage(error.message)] };
  revalidatePath('/content');
  const ids = (data as { lesson_ids: string[] }).lesson_ids;
  return { status: 'imported', messages: [`Импортировано: ${summary}. Все уроки сохранены как черновики — проверьте их в предпросмотре и опубликуйте.`], lessonIds: ids };
}
