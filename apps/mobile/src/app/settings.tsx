import { LESSON_STYLES, type LessonStyle } from '@omalingo/domain';
import { colors, spacing } from '@omalingo/design-tokens';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch, View } from 'react-native';

import { UI_LOCALES } from '@/i18n';
import { api } from '@/lib/api';
import { deviceTimeZone } from '@/lib/device';
import { setFeedbackPrefs, useFeedbackPrefs } from '@/lib/feedbackPrefs';
import { invalidateProgress, useHome, useJourney } from '@/lib/queries';
import { releaseSfx } from '@/lib/sfx';
import { signOutByUser } from '@/lib/session';
import { hasVoiceConsent, setVoiceConsent } from '@/lib/speechRecognition';
import { useAuth } from '@/providers/AuthProvider';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Chip } from '@/ui/Chip';
import { Field } from '@/ui/Field';
import { Screen } from '@/ui/Screen';
import { ErrorView, InlineError, LoadingView } from '@/ui/StatusView';

const UI_LOCALE_NAMES: Record<(typeof UI_LOCALES)[number], string> = { ru: 'Русский', kk: 'Қазақша', en: 'English' };

export default function Settings() {
  const { t, i18n } = useTranslation();
  const { session } = useAuth();
  const qc = useQueryClient();
  const home = useHome();
  const [name, setName] = useState<string | null>(null);
  const [hero, setHero] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [showDelete, setShowDelete] = useState(false);

  if (home.isLoading) return <Screen><LoadingView /></Screen>;
  if (home.isError || !home.data || !session) return <Screen><ErrorView error={home.error} onRetry={() => home.refetch()} /></Screen>;
  const h = home.data;
  const uid = session.user.id;
  const deviceTz = deviceTimeZone();

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setError(null); setSaved(false);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['home'] });
      setSaved(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen>
      <AppText variant="title" accessibilityRole="header">{t('settings.title')}</AppText>

      <Card>
        <AppText variant="heading">{t('settings.account')}</AppText>
        <AppText color={colors.textMuted}>{session.user.email}</AppText>
        <Field label={t('settings.displayName')} value={name ?? h.profile.display_name ?? ''} onChangeText={setName} maxLength={40} />
        <Field label={t('settings.heroName')} value={hero ?? h.avatar.name} onChangeText={setHero} maxLength={24} />
        <Button title={t('common.save')} loading={busy === 'profile'} onPress={() => run('profile', async () => {
          if (name !== null && name.trim()) await api.updateProfile({ display_name: name.trim() }, uid);
          if (hero !== null && hero.trim()) await api.renameHero(hero.trim(), uid);
        })} />
      </Card>

      <Card>
        <AppText variant="heading">{t('settings.interfaceLanguage')}</AppText>
        <View accessibilityRole="radiogroup" style={{ gap: spacing.sm }}>
          {UI_LOCALES.map((loc) => (
            <Chip key={loc} label={UI_LOCALE_NAMES[loc]} selected={i18n.language === loc} onPress={() => run('locale', async () => {
              await api.updateProfile({ ui_locale: loc }, uid);
              await i18n.changeLanguage(loc);
            })} />
          ))}
        </View>
        {i18n.language === 'kk' ? <AppText variant="caption" color={colors.textMuted}>{t('settings.kkDraft')}</AppText> : null}
      </Card>

      <LessonStyleCard userId={uid} />
      <MotionSoundCard />
      <TesterCard />

      <Card>
        <AppText variant="heading">{t('settings.timezone')}</AppText>
        <AppText color={colors.textMuted}>{h.profile.timezone}</AppText>
        {deviceTz !== h.profile.timezone ? (
          <Button kind="secondary" title={t('settings.useDeviceTz', { tz: deviceTz })} loading={busy === 'tz'}
            onPress={() => run('tz', () => api.updateProfile({ timezone: deviceTz }, uid))} />
        ) : null}
      </Card>

      {saved ? <AppText color={colors.success} accessibilityRole="alert">✓ {t('common.saved')}</AppText> : null}
      <InlineError error={error} />

      <Card>
        <AppText variant="heading">{t('settings.privacy')}</AppText>
        <AppText color={colors.textMuted}>{t('settings.privacyBody')}</AppText>
        <VoiceConsentRow />
      </Card>

      <Button kind="secondary" title={t('auth.signOut')} onPress={() => { qc.clear(); void signOutByUser(); }} />

      <Card style={{ borderColor: colors.error }}>
        {!showDelete ? (
          <Button kind="danger" title={t('settings.deleteAccount')} onPress={() => setShowDelete(true)} />
        ) : (
          <View style={{ gap: spacing.md }}>
            <AppText variant="heading">{t('settings.deleteTitle')}</AppText>
            <AppText color={colors.textMuted}>{t('settings.deleteBody')}</AppText>
            <Field label="DELETE" value={confirmText} onChangeText={setConfirmText} autoCapitalize="characters" />
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button kind="secondary" title={t('common.cancel')} onPress={() => { setShowDelete(false); setConfirmText(''); }} style={{ flex: 1 }} />
              <Button kind="danger" title={t('settings.deleteConfirm')} disabled={confirmText !== 'DELETE'} loading={busy === 'delete'} style={{ flex: 1 }}
                onPress={async () => {
                  setBusy('delete'); setError(null);
                  try {
                    await api.deleteAccount();
                    qc.clear();
                    await signOutByUser('local');
                  } catch (e) {
                    setError(e);
                    setBusy(null);
                  }
                }} />
            </View>
          </View>
        )}
      </Card>
    </Screen>
  );
}

/** Audio consent can be withdrawn at any time; the app then asks again before the next speaking exercise. */
function VoiceConsentRow() {
  const { t } = useTranslation();
  const [state, setState] = useState<'unknown' | 'granted' | 'none' | 'revoked'>('unknown');
  useEffect(() => { void hasVoiceConsent().then((g) => setState(g ? 'granted' : 'none')); }, []);
  if (state === 'revoked') return <AppText accessibilityLiveRegion="polite">{t('settings.voiceConsentRevoked')}</AppText>;
  if (state !== 'granted') return null;
  return (
    <View style={{ gap: spacing.sm }}>
      <AppText>{t('settings.voiceConsent')}</AppText>
      <Button kind="secondary" title={t('settings.voiceConsentRevoke')} onPress={async () => { await setVoiceConsent(false); setState('revoked'); }} />
    </View>
  );
}

const STYLE_LABEL = { classic: 'fs.styleClassic', fun: 'fs.styleFun', focus: 'fs.styleFocus' } as const;

/** Classic / Fun / Focus: how FIRST STEPS lessons talk to the learner (same tasks and grading). */
function LessonStyleCard({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const style = useQuery({ queryKey: ['lesson-style', userId], queryFn: () => api.lessonStyle(userId) });
  const [error, setError] = useState<unknown>(null);
  const choose = async (s: LessonStyle) => {
    setError(null);
    try {
      await api.setLessonStyle(s, userId);
      await qc.invalidateQueries({ queryKey: ['lesson-style', userId] });
    } catch (e) { setError(e); }
  };
  return (
    <Card>
      <AppText variant="heading">{t('settings.lessonStyle')}</AppText>
      <View accessibilityRole="radiogroup" style={{ gap: spacing.sm }}>
        {LESSON_STYLES.map((s) => (
          <Chip key={s} label={t(STYLE_LABEL[s])} selected={style.data === s} disabled={!style.data} onPress={() => { void choose(s); }} />
        ))}
      </View>
      <InlineError error={error} />
    </Card>
  );
}

/** Visible only to testers (server decides). Switches the learning path to the draft FIRST STEPS course and back. */
function TesterCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const tester = useQuery({ queryKey: ['is-tester'], queryFn: api.isTester });
  const journey = useJourney();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (tester.data !== true) return null;
  const onTestCourse = !!journey.data?.course?.test_mode;
  const toggle = async () => {
    setBusy(true); setError(null); setDone(false);
    try {
      await api.setTestCourse(onTestCourse ? null : 'EN-PREA1-FIRST-STEPS');
      await invalidateProgress(qc);
      setDone(true);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <Card style={{ borderColor: colors.accent }}>
      <AppText variant="heading">🧪 {t('settings.testCourse')}</AppText>
      <AppText color={colors.textMuted}>{t('settings.testCourseBody')}</AppText>
      <Button kind={onTestCourse ? 'secondary' : 'primary'} loading={busy} disabled={journey.isLoading}
        title={onTestCourse ? t('settings.testCourseOff') : t('settings.testCourseOn')} onPress={() => { void toggle(); }} />
      {done ? <AppText color={colors.success} accessibilityRole="alert">✓ {t('settings.testCourseSwitched')}</AppText> : null}
      <InlineError error={error} />
    </Card>
  );
}

/** Animations and interface sounds (D45). Stored on this device; system "Reduce motion" is always respected. */
function MotionSoundCard() {
  const { t } = useTranslation();
  const prefs = useFeedbackPrefs();
  return (
    <Card>
      <AppText variant="heading">{t('settings.motionTitle')}</AppText>
      <ToggleRow label={t('settings.animations')} note={t('settings.animationsNote')} value={prefs.animations}
        onChange={(v) => { void setFeedbackPrefs({ animations: v }); }} />
      <ToggleRow label={t('settings.sounds')} note={t('settings.soundsNote')} value={prefs.sounds}
        onChange={(v) => { if (!v) releaseSfx(); void setFeedbackPrefs({ sounds: v }); }} />
    </Card>
  );
}

function ToggleRow({ label, note, value, onChange }: { label: string; note: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={{ gap: spacing.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, minHeight: 48 }}>
        <AppText style={{ flex: 1 }}>{label}</AppText>
        <Switch value={value} onValueChange={onChange} accessibilityLabel={label}
          trackColor={{ false: colors.surfaceHigh, true: colors.accent }} thumbColor={colors.text} />
      </View>
      <AppText variant="caption" color={colors.textMuted}>{note}</AppText>
    </View>
  );
}
