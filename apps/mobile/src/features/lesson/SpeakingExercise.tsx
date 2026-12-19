import type { ExerciseAnswer } from '@omalingo/domain';
import { colors, radius, spacing } from '@omalingo/design-tokens';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import {
  hasVoiceConsent, recognizeOnce, type RecognitionOutcome, type RecognitionSession, requestSpeechPermission,
  setVoiceConsent, speechSupport,
} from '@/lib/speechRecognition';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Field } from '@/ui/Field';

type Mode = 'idle' | 'consent' | 'listening' | 'heard' | 'typing';
type Problem = 'noModule' | 'noOnDevice' | 'notAllowed' | 'languageUnavailable' | 'noSpeech' | 'failed' | null;

const reasonToProblem: Record<Extract<RecognitionOutcome, { kind: 'error' }>['reason'], Problem> = {
  no_speech: 'noSpeech', not_allowed: 'notAllowed', language_unavailable: 'languageUnavailable', interrupted: null, failed: 'failed',
};

/**
 * «Скажи вслух». Voice path: in-app consent → OS permission → on-device recognition → learner sees what
 * was heard → submits {mode:'voice', texts}. Typed path is always available (accessibility, quiet places,
 * Expo Go) and is clearly labelled: it is graded but earns no VOICE points.
 */
export function SpeakingExercise({ question, target, lang, locked, submitting, onSubmit, listen, submitLabel }: {
  /** Phrase to read aloud; omitted for open answers (FIRST STEPS: "Answer What's your name?"). */
  question: string; target?: string; lang: string; locked: boolean; submitting: boolean;
  onSubmit: (a: ExerciseAnswer) => void; listen: React.ReactNode; submitLabel?: string;
}) {
  const { t } = useTranslation();
  const support = speechSupport();
  const [mode, setMode] = useState<Mode>(support === 'ok' ? 'idle' : 'typing');
  const [problem, setProblem] = useState<Problem>(support === 'no_module' ? 'noModule' : support === 'no_on_device' ? 'noOnDevice' : null);
  const [interim, setInterim] = useState('');
  const [texts, setTexts] = useState<string[]>([]);
  const [typed, setTyped] = useState('');
  const session = useRef<RecognitionSession | null>(null);

  useEffect(() => () => session.current?.abort(), []);

  const listenNow = async () => {
    setProblem(null);
    if (!(await requestSpeechPermission())) { setProblem('notAllowed'); setMode('idle'); return; }
    setInterim('');
    setMode('listening');
    const s = recognizeOnce(lang, setInterim);
    session.current = s;
    const out = await s.done;
    session.current = null;
    if (out.kind === 'ok') { setTexts(out.texts); setMode('heard'); return; }
    setProblem(reasonToProblem[out.reason]);
    setMode('idle');
  };
  const startVoice = async () => {
    if (await hasVoiceConsent()) await listenNow();
    else setMode('consent');
  };

  const voiceAvailable = support === 'ok';
  return (
    <View style={styles.gap}>
      <AppText variant="title" accessibilityRole="header">{question}</AppText>
      {target ? (
        <View style={styles.target}>
          <AppText variant="caption" color={colors.textMuted}>{t('speak.sayAloud')}</AppText>
          <AppText variant="heading">{target}</AppText>
        </View>
      ) : <AppText color={colors.textMuted}>{t('fs.speakFree')}</AppText>}
      {listen}

      {problem ? <AppText color={colors.errorText} accessibilityLiveRegion="polite">{t(`speak.${problem}`)}</AppText> : null}

      {!locked && mode === 'consent' ? (
        <View style={styles.card}>
          <AppText variant="label">{t('speak.consentTitle')}</AppText>
          <AppText color={colors.textMuted}>{t('speak.consentBody')}</AppText>
          <Button title={t('speak.consentAllow')} onPress={() => { void setVoiceConsent(true).then(listenNow); }} />
          <Button kind="secondary" title={t('speak.consentDecline')} onPress={() => setMode('typing')} />
        </View>
      ) : null}

      {!locked && mode === 'idle' ? (
        <View style={styles.gapSm}>
          <Button title={t('speak.start')} onPress={() => { void startVoice(); }} />
          <Button kind="ghost" title={t('speak.typeInstead')} onPress={() => setMode('typing')} />
        </View>
      ) : null}

      {mode === 'listening' ? (
        <View style={styles.gapSm} accessibilityLiveRegion="polite">
          <AppText>{t('speak.listening')}</AppText>
          {interim ? <AppText color={colors.textMuted}>{interim}</AppText> : null}
          <Button title={t('speak.stop')} onPress={() => session.current?.stop()} />
        </View>
      ) : null}

      {mode === 'heard' ? (
        <View style={styles.gapSm}>
          <AppText accessibilityLiveRegion="polite">{t('speak.heard', { text: texts[0] })}</AppText>
          {!locked ? (
            <View style={styles.row}>
              <Button kind="secondary" title={t('speak.retry')} onPress={() => { void listenNow(); }} style={styles.flex} />
              <Button title={submitLabel ?? t('lesson.check')} loading={submitting} style={styles.flex} onPress={() => onSubmit({ mode: 'voice', texts })} />
            </View>
          ) : null}
        </View>
      ) : null}

      {mode === 'typing' ? (
        <View style={styles.gapSm}>
          <Field
            label={t('speak.typeLabel')} value={typed} onChangeText={setTyped} editable={!locked}
            autoCapitalize="none" autoCorrect={false} maxLength={300}
          />
          <AppText variant="caption" color={colors.textMuted}>{t('speak.typedNote')}</AppText>
          {!locked ? (
            <>
              <Button title={submitLabel ?? t('lesson.check')} disabled={!typed.trim()} loading={submitting} onPress={() => onSubmit({ mode: 'typed', text: typed.trim() })} />
              {voiceAvailable ? <Button kind="ghost" title={t('speak.backToVoice')} onPress={() => { setProblem(null); setMode('idle'); }} /> : null}
            </>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: spacing.lg },
  gapSm: { gap: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
  target: { gap: spacing.xs, backgroundColor: colors.surface, padding: spacing.md, borderRadius: radius.lg },
  card: { gap: spacing.sm, backgroundColor: colors.surfaceHigh, padding: spacing.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border },
});
