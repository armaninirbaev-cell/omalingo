import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isEmail, isStrongEnough } from '@/features/auth/validation';
import { api } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Field } from '@/ui/Field';
import { Screen } from '@/ui/Screen';
import { InlineError } from '@/ui/StatusView';

export default function SignUp() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const submit = async () => {
    if (!isEmail(email)) return setError(t('auth.invalidEmail'));
    if (!isStrongEnough(password)) return setError(t('auth.shortPassword'));
    setBusy(true);
    setError(null);
    const { data, error: e } = await supabase.auth.signUp({ email: email.trim(), password });
    setBusy(false);
    if (e) return setError(e);
    if (data.session) void api.track('onboarding_started');
  };

  return (
    <Screen>
      <AppText variant="title" accessibilityRole="header">{t('auth.signUp')}</AppText>
      <Field label={t('auth.email')} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
      <Field label={t('auth.password')} hint={t('auth.passwordHint')} value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" />
      <InlineError error={error} />
      <Button title={t('auth.signUp')} loading={busy} disabled={!email || !password} onPress={submit} />
      <Button kind="ghost" title={t('auth.haveAccount')} onPress={() => router.replace('/sign-in')} />
    </Screen>
  );
}
