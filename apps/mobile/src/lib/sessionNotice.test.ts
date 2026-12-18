import { act, renderHook } from '@testing-library/react-native';

import { dismissSessionNotice, onSessionEnded, setUserInitiatedSignOut, useSessionExpiredNotice } from './sessionNotice';

describe('session expired notice', () => {
  afterEach(async () => { await act(async () => dismissSessionNotice()); setUserInitiatedSignOut(false); });

  it('stays silent for a sign-out the user asked for', async () => {
    const { result } = await renderHook(() => useSessionExpiredNotice());
    setUserInitiatedSignOut(true);
    await act(async () => onSessionEnded());
    expect(result.current).toBe(false);
  });

  it('shows once for any other sign-out and can be dismissed', async () => {
    const { result } = await renderHook(() => useSessionExpiredNotice());
    await act(async () => { onSessionEnded(); onSessionEnded(); });
    expect(result.current).toBe(true);
    await act(async () => dismissSessionNotice());
    expect(result.current).toBe(false);
  });
});
