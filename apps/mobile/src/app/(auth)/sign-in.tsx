import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isEmail } from '@/features/auth/validation';
import { supabase } from '@/lib/supabase';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Field } from '@/ui/Field';
import { Screen } from '@/ui/Screen';
import { SessionNotice } from '@/ui/SessionNotice';
import { InlineError } from '@/ui/StatusView';

export default function SignIn() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const submit = async () => {
    if (!isEmail(email)) return setError(t('auth.invalidEmail'));
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (e) setError(e);
    // On success the root gate switches stacks automatically.
  };

  return (
    <Screen>
      <SessionNotice />
      <AppText variant="title" accessibilityRole="header">{t('auth.signIn')}</AppText>
      <Field label={t('auth.email')} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
      <Field label={t('auth.password')} value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" />
      <InlineError error={error} />
      <Button title={t('auth.signIn')} loading={busy} disabled={!email || !password} onPress={submit} />
      <Button kind="ghost" title={t('auth.forgot')} onPress={() => router.push('/forgot-password')} />
      <Button kind="ghost" title={t('auth.noAccount')} onPress={() => router.replace('/sign-up')} />
    </Screen>
  );
}
