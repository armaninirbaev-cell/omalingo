import {
  type Exercise, type ExerciseAnswer, listeningChoicePrompt, multipleChoicePrompt, speakingPrompt, textInputPrompt, wordOrderPrompt,
} from '@omalingo/domain';
import { colors, minTouchTarget, radius, spacing } from '@omalingo/design-tokens';
import * as Speech from 'expo-speech';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { ensurePlaybackAudio } from '@/lib/audio';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Chip } from '@/ui/Chip';
import { Field } from '@/ui/Field';

import { FirstStepsExercise } from './FirstStepsExercise';
import { SpeakingExercise } from './SpeakingExercise';

interface Props {
  exercise: Exercise;
  locked: boolean;           // true while feedback is shown or request in flight
  submitting: boolean;
  onSubmit: (answer: ExerciseAnswer) => void;
  /** FIRST STEPS listening fallback (lesson attempts only). */
  reveal?: () => Promise<string>;
}

/** FIRST STEPS DTOs carry a localized `instruction`; legacy prompts carry `question`. */
const isFirstSteps = (ex: Exercise) => typeof ex.prompt.instruction === 'object' && ex.prompt.instruction !== null;

export function ExerciseView({ exercise, locked, submitting, onSubmit, reveal }: Props) {
  const { t } = useTranslation();
  const [showHint, setShowHint] = useState(false);

  let body: React.ReactNode;
  if (isFirstSteps(exercise)) {
    return <FirstStepsExercise exercise={exercise} locked={locked} submitting={submitting} onSubmit={onSubmit} reveal={reveal} />;
  }
  switch (exercise.type) {
    case 'multiple_choice': {
      const p = multipleChoicePrompt.safeParse(exercise.prompt);
      body = p.success ? <ChoiceInput question={p.data.question} options={p.data.options} locked={locked} submitting={submitting} onSubmit={onSubmit} /> : <Unsupported />;
      break;
    }
    case 'listening_choice': {
      const p = listeningChoicePrompt.safeParse(exercise.prompt);
      body = p.success ? (
        <View style={styles.gap}>
          <ListenPanel text={p.data.audio_text} lang={p.data.audio_lang} />
          <ChoiceInput question={p.data.question} options={p.data.options} locked={locked} submitting={submitting} onSubmit={onSubmit} />
        </View>
      ) : <Unsupported />;
      break;
    }
    case 'text_input': {
      const p = textInputPrompt.safeParse(exercise.prompt);
      body = p.success ? <TextAnswer question={p.data.question} placeholder={p.data.placeholder} locked={locked} submitting={submitting} onSubmit={onSubmit} /> : <Unsupported />;
      break;
    }
    case 'word_order': {
      const p = wordOrderPrompt.safeParse(exercise.prompt);
      body = p.success ? <WordOrder question={p.data.question} tokens={p.data.tokens} locked={locked} submitting={submitting} onSubmit={onSubmit} /> : <Unsupported />;
      break;
    }
    case 'speaking': {
      const p = speakingPrompt.safeParse(exercise.prompt);
      body = p.success ? (
        <SpeakingExercise
          question={p.data.question} target={p.data.target_text} lang={p.data.speech_lang}
          locked={locked} submitting={submitting} onSubmit={onSubmit}
          listen={<ListenPanel text={p.data.target_text} lang={p.data.speech_lang} hideTranscript />}
        />
      ) : <Unsupported />;
      break;
    }
    default:
      body = <Unsupported />;
  }

  return (
    <View style={styles.gap}>
      {body}
      {exercise.hint && !locked ? (
        showHint
          ? <AppText color={colors.accentText}>{t('lesson.hint')}: {exercise.hint}</AppText>
          : <Button kind="ghost" title={t('lesson.showHint')} onPress={() => setShowHint(true)} />
      ) : null}
    </View>
  );
}

function Unsupported() {
  const { t } = useTranslation();
  return <AppText color={colors.errorText}>{t('lesson.unsupported')}</AppText>;
}

function ChoiceInput({ question, options, locked, submitting, onSubmit }: {
  question: string; options: { id: string; text: string }[]; locked: boolean; submitting: boolean; onSubmit: (a: ExerciseAnswer) => void;
}) {
  const { t } = useTranslation();
  const [choice, setChoice] = useState<string | null>(null);
  return (
    <View style={styles.gap}>
      <AppText variant="title" accessibilityRole="header">{question}</AppText>
      <View accessibilityRole="radiogroup" style={styles.gapSm}>
        {options.map((o) => (
          <Chip key={o.id} label={o.text} selected={choice === o.id} disabled={locked} onPress={() => setChoice(o.id)} />
        ))}
      </View>
      {!locked ? <Button title={t('lesson.check')} disabled={!choice} loading={submitting} onPress={() => choice && onSubmit({ choice })} /> : null}
    </View>
  );
}

function TextAnswer({ question, placeholder, locked, submitting, onSubmit }: {
  question: string; placeholder?: string; locked: boolean; submitting: boolean; onSubmit: (a: ExerciseAnswer) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const canSubmit = text.trim().length > 0;
  return (
    <View style={styles.gap}>
      <AppText variant="title" accessibilityRole="header">{question}</AppText>
      <Field
        label={t('lesson.typeAnswer')} value={text} onChangeText={setText} placeholder={placeholder}
        editable={!locked} autoCapitalize="none" autoCorrect={false} maxLength={300}
        returnKeyType="done" onSubmitEditing={() => canSubmit && !locked && onSubmit({ text: text.trim() })}
      />
      {!locked ? <Button title={t('lesson.check')} disabled={!canSubmit} loading={submitting} onPress={() => onSubmit({ text: text.trim() })} /> : null}
    </View>
  );
}

function WordOrder({ question, tokens, locked, submitting, onSubmit }: {
  question: string; tokens: string[]; locked: boolean; submitting: boolean; onSubmit: (a: ExerciseAnswer) => void;
}) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<number[]>([]);
  const sentence = picked.map((i) => tokens[i]).join(' ');
  return (
    <View style={styles.gap}>
      <AppText variant="title" accessibilityRole="header">{question}</AppText>
      <View style={styles.answerLine} accessibilityLabel={sentence || t('lesson.tapWords')} accessibilityLiveRegion="polite">
        <AppText variant="heading">{sentence || ' '}</AppText>
      </View>
      <AppText variant="caption" color={colors.textMuted}>{t('lesson.tapWords')}</AppText>
      <View style={styles.tokens}>
        {tokens.map((tok, i) => {
          const used = picked.includes(i);
          return (
            <Pressable
              key={`${tok}-${i}`} accessibilityRole="button" accessibilityState={{ disabled: used || locked }}
              accessibilityLabel={tok} disabled={used || locked} onPress={() => setPicked((p) => [...p, i])}
              style={[styles.token, used && styles.tokenUsed]}>
              <AppText variant="label">{tok}</AppText>
            </Pressable>
          );
        })}
      </View>
      {!locked ? (
        <View style={styles.row}>
          <Button kind="secondary" title={t('lesson.clear')} onPress={() => setPicked([])} disabled={picked.length === 0} style={styles.flex} />
          <Button title={t('lesson.check')} disabled={picked.length === 0} loading={submitting} style={styles.flex}
            onPress={() => onSubmit({ tokens: picked.map((i) => tokens[i] as string) })} />
        </View>
      ) : null}
    </View>
  );
}

/** Device text-to-speech (free, on-device). A transcript is always available as an accessible alternative. */
// expo-speech multiplies these by the platform's default rate (iOS: AVSpeechUtteranceDefaultSpeechRate).
// The slow rate is set well apart from normal so the difference is clearly audible even on short phrases.
const NORMAL_RATE = 1;
const SLOW_RATE = 0.4;

function ListenPanel({ text, lang, hideTranscript }: { text: string; lang: string; hideTranscript?: boolean }) {
  const { t } = useTranslation();
  const [showText, setShowText] = useState(false);
  const [ttsFailed, setTtsFailed] = useState(false);
  const speak = async (rate: number) => {
    try {
      await ensurePlaybackAudio();
      await Speech.stop();
      // Some iOS voices barely change speed with `rate`, so slow mode also speaks word by word
      // (queued utterances), which leaves an audible pause between words with any voice.
      const parts = rate === SLOW_RATE ? text.split(/\s+/).filter(Boolean) : [text];
      for (const part of parts) Speech.speak(part, { language: lang, rate, onError: () => setTtsFailed(true) });
    } catch {
      setTtsFailed(true);
    }
  };
  return (
    <View style={styles.listen}>
      <View style={styles.row}>
        <Button title={`🔊 ${t('lesson.listen')}`} onPress={() => { void speak(NORMAL_RATE); }} style={styles.flex} />
        <Button kind="secondary" title={`🐢 ${t('lesson.listenSlow')}`} onPress={() => { void speak(SLOW_RATE); }} style={styles.flex} />
      </View>
      {ttsFailed ? <AppText color={colors.errorText}>{t('lesson.ttsUnavailable')}</AppText> : null}
      {hideTranscript ? null : showText || ttsFailed
        ? <AppText color={colors.textMuted}>{t('lesson.transcript', { text })}</AppText>
        : <Button kind="ghost" title={t('lesson.showTranscript')} onPress={() => setShowText(true)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: spacing.lg },
  gapSm: { gap: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
  answerLine: { minHeight: minTouchTarget, borderBottomWidth: 2, borderBottomColor: colors.border, justifyContent: 'flex-end', paddingBottom: spacing.xs },
  tokens: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  token: {
    minHeight: minTouchTarget, minWidth: minTouchTarget, paddingHorizontal: spacing.lg, borderRadius: radius.md,
    backgroundColor: colors.surfaceHigh, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center',
  },
  tokenUsed: { opacity: 0.3 },
  listen: { gap: spacing.sm, backgroundColor: colors.surface, padding: spacing.md, borderRadius: radius.lg },
});
