/**
 * Public client configuration. Only values intended to be public may be here
 * (Supabase URL + anon/publishable key, protected by RLS). Never put secrets in EXPO_PUBLIC_*.
 */
export const env = {
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
};

export const isConfigured = env.supabaseUrl.length > 0 && env.supabaseAnonKey.length > 0;
