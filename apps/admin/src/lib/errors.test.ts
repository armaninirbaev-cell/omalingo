import { describe, expect, it } from 'vitest';

import { contentErrorMessage } from './errors';

describe('contentErrorMessage', () => {
  it('maps known server codes to Russian text', () => {
    expect(contentErrorMessage('level_has_no_published_lessons')).toMatch(/без опубликованных уроков/);
    expect(contentErrorMessage('forbidden')).toMatch(/прав/);
  });
  it('does not confuse codes that share a prefix', () => {
    expect(contentErrorMessage('language_needs_course')).toMatch(/единственный курс/);
    expect(contentErrorMessage('no_published_course')).toMatch(/нет опубликованного/);
  });
  it('falls back to the raw message', () => {
    expect(contentErrorMessage('something odd')).toBe('something odd');
    expect(contentErrorMessage(null)).toBe('Неизвестная ошибка');
  });
});
