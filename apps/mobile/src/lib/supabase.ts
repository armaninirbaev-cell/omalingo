import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

import { env, isConfigured } from './env';
import { onSessionEnded } from './sessionNotice';

// Wraps storage so that a session removed by the client itself (e.g. refresh token rejected at start-up,
// which emits no SIGNED_OUT event) still shows the "session expired" notice.
const baseStorage = Platform.OS === 'web' && typeof window === 'undefined' ? undefined : AsyncStorage;
const storage = baseStorage && {
  getItem: (k: string) => baseStorage.getItem(k),
  setItem: (k: string, v: string) => baseStorage.setItem(k, v),
  removeItem: async (k: string) => {
    const had = k.endsWith('-auth-token') && (await baseStorage.getItem(k)) != null;
    await baseStorage.removeItem(k);
    if (had) onSessionEnded();
  },
};

export const supabase = createClient(
  isConfigured ? env.supabaseUrl : 'http://localhost:54321',
  isConfigured ? env.supabaseAnonKey : 'not-configured',
  {
    auth: {
      storage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  },
);

// Refresh tokens only while the app is in the foreground (Supabase RN guidance).
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
