import { errorKey } from './errors';

describe('errorKey', () => {
  it('maps server codes', () => {
    expect(errorKey(new Error('lesson_locked'))).toBe('errors.lesson_locked');
    expect(errorKey(new Error('Invalid login credentials'))).toBe('errors.invalid_credentials');
    expect(errorKey(new Error('TypeError: Network request failed'))).toBe('errors.network');
    expect(errorKey('weird')).toBe('errors.generic');
  });
});
