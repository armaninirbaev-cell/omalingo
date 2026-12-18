import { colors } from '@omalingo/design-tokens';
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
  const [checkEmail, setCheckEmail] = useState(false);
  const [code, setCode] = useState('');

  const submit = async () => {
    if (!isEmail(email)) return setError(t('auth.invalidEmail'));
    if (!isStrongEnough(password)) return setError(t('auth.shortPassword'));
    setBusy(true);
    setError(null);
    const { data, error: e } = await supabase.auth.signUp({ email: email.trim(), password });
    setBusy(false);
    if (e) return setError(e);
    // With e-mail confirmation enabled (staging/production) there is no session until the link is opened.
    if (data.session) void api.track('onboarding_started');
    else setCheckEmail(true);
  };

  // E-mail confirmation by 6-digit code (same approach as password recovery, D16): no deep links or web domain needed.
  const confirm = async () => {
    setBusy(true);
    setError(null);
    const { data, error: e } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
    setBusy(false);
    if (e) return setError(e);
    if (data.session) void api.track('onboarding_started'); // the root gate moves on to onboarding
  };

  const resend = async () => {
    setError(null);
    const { error: e } = await supabase.auth.resend({ type: 'signup', email: email.trim() });
    if (e) setError(e);
  };

  if (checkEmail) {
    return (
      <Screen>
        <AppText variant="title" accessibilityRole="header">{t('auth.confirmTitle')}</AppText>
        <AppText color={colors.textMuted}>{t('auth.checkEmail', { email: email.trim() })}</AppText>
        <Field label={t('auth.code')} value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={10} />
        <InlineError error={error} />
        <Button title={t('auth.confirm')} loading={busy} disabled={code.trim().length < 6} onPress={confirm} />
        <Button kind="secondary" title={t('auth.resendCode')} onPress={resend} />
        <Button kind="ghost" title={t('auth.haveAccount')} onPress={() => router.replace('/sign-in')} />
      </Screen>
    );
  }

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
