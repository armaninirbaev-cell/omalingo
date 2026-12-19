import { UI_LOCALES } from '@/i18n'; // also initialises i18next

import { colors } from '@omalingo/design-tokens';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { api } from '@/lib/api';
import { isConfigured } from '@/lib/env';
import { useHome } from '@/lib/queries';
import { verifySessionAfterError } from '@/lib/session';
import { AuthProvider, useAuth } from '@/providers/AuthProvider';
import { AppText } from '@/ui/AppText';
import { OfflineBanner } from '@/ui/OfflineBanner';
import { ErrorView, LoadingView } from '@/ui/StatusView';

void SplashScreen.preventAutoHideAsync();

// Any failed request triggers a (deduplicated) check with the auth server: a dead session signs out
// locally with a notice instead of leaving the user on an endless "Retry" screen.
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
  queryCache: new QueryCache({ onError: () => { void verifySessionAfterError(); } }),
  mutationCache: new MutationCache({ onError: () => { void verifySessionAfterError(); } }),
});

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: colors.background, card: colors.backgroundRaised, text: colors.text, border: colors.border, primary: colors.accent },
};

export default function RootLayout() {
  return (
    <ThemeProvider value={theme}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <StatusBar style="light" />
          <OfflineBanner />
          {isConfigured ? <Gate /> : <NotConfigured />}
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

function Gate() {
  const { session, initializing } = useAuth();
  const home = useHome();
  const { i18n } = useTranslation();
  const signedIn = !!session;
  const onboarded = home.data?.profile.onboarding_status === 'completed';

  useEffect(() => {
    if (!initializing && (!signedIn || !home.isLoading)) void SplashScreen.hideAsync();
  }, [initializing, signedIn, home.isLoading]);

  // Interface language follows the profile setting (falls back to device locale).
  const uiLocale = home.data?.profile.ui_locale;
  useEffect(() => {
    if (uiLocale && (UI_LOCALES as readonly string[]).includes(uiLocale) && i18n.language !== uiLocale) void i18n.changeLanguage(uiLocale);
  }, [uiLocale, i18n]);

  useEffect(() => {
    if (signedIn) void api.track('app_open');
    else queryClient.clear(); // never show one account's cached data to the next
  }, [signedIn]);

  if (initializing || (signedIn && home.isLoading)) {
    return <View style={{ flex: 1, backgroundColor: colors.background }}><LoadingView /></View>;
  }
  if (signedIn && home.isError) {
    return <View style={{ flex: 1, backgroundColor: colors.background }}><ErrorView error={home.error} onRetry={() => home.refetch()} /></View>;
  }

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !onboarded}>
        <Stack.Screen name="onboarding" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && onboarded}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="lesson/[id]" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
        <Stack.Screen name="review" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
        <Stack.Screen name="game/[lessonId]" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
        <Stack.Screen name="video/[lessonId]" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
        <Stack.Screen name="test/[id]" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
        <Stack.Screen name="settings" options={{ headerShown: true, title: '' }} />
      </Stack.Protected>
    </Stack>
  );
}

function NotConfigured() {
  const { t } = useTranslation();
  return (
    <View style={{ flex: 1, backgroundColor: colors.background, justifyContent: 'center', padding: 24, gap: 12 }}>
      <AppText variant="title">{t('config.title')}</AppText>
      <AppText color={colors.textMuted}>{t('config.body')}</AppText>
    </View>
  );
}
