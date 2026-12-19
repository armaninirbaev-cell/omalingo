import { isDeadSessionError } from './session';

jest.mock('./supabase', () => ({ supabase: { auth: {} } }));

describe('isDeadSessionError', () => {
  it('treats revoked / missing users and sessions as dead', () => {
    expect(isDeadSessionError({ status: 403, code: 'user_not_found' })).toBe(true);
    expect(isDeadSessionError({ code: 'session_not_found' })).toBe(true);
    expect(isDeadSessionError({ status: 401 })).toBe(true);
  });
  it('never signs out on network or server hiccups', () => {
    expect(isDeadSessionError(null)).toBe(false);
    expect(isDeadSessionError({ status: 0 })).toBe(false);
    expect(isDeadSessionError({ status: 500, code: 'unexpected_failure' })).toBe(false);
    expect(isDeadSessionError({ status: 429, code: 'over_request_rate_limit' })).toBe(false);
  });
});
