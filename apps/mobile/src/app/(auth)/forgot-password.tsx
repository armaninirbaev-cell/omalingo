import { colors } from '@omalingo/design-tokens';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isEmail, isStrongEnough } from '@/features/auth/validation';
import { supabase } from '@/lib/supabase';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Field } from '@/ui/Field';
import { Screen } from '@/ui/Screen';
import { InlineError } from '@/ui/StatusView';

/** Recovery with a 6-digit email code (no deep links needed). */
export default function ForgotPassword() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const send = async () => {
    if (!isEmail(email)) return setError(t('auth.invalidEmail'));
    setBusy(true); setError(null);
    const { error: e } = await supabase.auth.resetPasswordForEmail(email.trim());
    setBusy(false);
    if (e) return setError(e);
    setSent(true);
  };

  const reset = async () => {
    if (!isStrongEnough(password)) return setError(t('auth.shortPassword'));
    setBusy(true); setError(null);
    const { error: e1 } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'recovery' });
    if (e1) { setBusy(false); return setError(e1); }
    const { error: e2 } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (e2) return setError(e2);
    // verifyOtp signed the user in; the root gate navigates onward.
  };

  return (
    <Screen>
      <AppText variant="title" accessibilityRole="header">{t('auth.resetTitle')}</AppText>
      <AppText color={colors.textMuted}>{t('auth.resetBody')}</AppText>
      <Field label={t('auth.email')} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" editable={!sent} />
      {!sent ? (
        <Button title={t('auth.sendCode')} loading={busy} disabled={!email} onPress={send} />
      ) : (
        <>
          <AppText color={colors.success}>{t('auth.codeSent')}</AppText>
          <Field label={t('auth.code')} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} autoComplete="one-time-code" textContentType="oneTimeCode" />
          <Field label={t('auth.newPassword')} hint={t('auth.passwordHint')} value={password} onChangeText={setPassword} secureTextEntry textContentType="newPassword" />
          <Button title={t('auth.setPassword')} loading={busy} disabled={code.length < 6 || !password} onPress={reset} />
        </>
      )}
      <InlineError error={error} />
    </Screen>
  );
}
