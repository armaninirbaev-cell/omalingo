import { dismissSessionNotice, setUserInitiatedSignOut } from './sessionNotice';
import { supabase } from './supabase';

export { dismissSessionNotice, onSessionEnded, useSessionExpiredNotice } from './sessionNotice';

/**
 * Session lifecycle helpers.
 * - A sign-out the user asked for is silent; any other sign-out (refresh token revoked, account removed
 *   on another device) shows a one-time "session expired" notice on the welcome / sign-in screens.
 * - After a failed request we ask the auth server whether the session is still valid. If it is not,
 *   we sign out locally instead of leaving the user on an endless "Retry" screen.
 */
export async function signOutByUser(scope: 'global' | 'local' = 'global'): Promise<void> {
  setUserInitiatedSignOut(true);
  dismissSessionNotice();
  try {
    await supabase.auth.signOut({ scope });
  } finally {
    setUserInitiatedSignOut(false);
  }
}

/** Auth-server answers that mean the stored session can never work again. */
export function isDeadSessionError(err: { status?: number; code?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code && ['user_not_found', 'session_not_found', 'bad_jwt', 'refresh_token_not_found', 'refresh_token_already_used'].includes(err.code)) return true;
  return err.status === 401 || err.status === 403;
}

let checking: Promise<boolean> | null = null;

/** Returns true if the session turned out to be dead and the user was signed out. Network failures never sign out. */
export function verifySessionAfterError(): Promise<boolean> {
  checking ??= (async () => {
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return false;
      const { error } = await supabase.auth.getUser();
      if (!isDeadSessionError(error as { status?: number; code?: string } | null)) return false;
      await supabase.auth.signOut({ scope: 'local' }); // emits SIGNED_OUT → notice
      return true;
    } catch {
      return false;
    } finally {
      checking = null;
    }
  })();
  return checking;
}
