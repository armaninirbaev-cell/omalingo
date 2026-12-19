import { LESSON_IMPORT_FORMAT, validateLessonImport } from '@omalingo/domain';
import { describe, expect, it } from 'vitest';

import { AI_PROMPT, EXAMPLE_FILE } from './lessonPrompt';

describe('AI lesson prompt', () => {
  it('embeds an example that passes the importer', () => {
    const r = validateLessonImport(EXAMPLE_FILE);
    expect(r.ok).toBe(true);
    expect(AI_PROMPT).toContain(EXAMPLE_FILE);
    expect(AI_PROMPT).toContain(LESSON_IMPORT_FORMAT);
  });
});
