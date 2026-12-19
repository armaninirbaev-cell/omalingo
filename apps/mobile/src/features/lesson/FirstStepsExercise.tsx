import {
  type Exercise, type ExerciseAnswer, fillGapDto, matchDto, type MediaRef, openSpeakingDto, singleChoiceDto, tokensDto,
  trueFalseDto, writingDto,
} from '@omalingo/domain';
import { colors, minTouchTarget, radius, spacing } from '@omalingo/design-tokens';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { type Loc, pick } from '@/lib/localized';
import { playMedia, stopMedia } from '@/lib/media';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Chip } from '@/ui/Chip';
import { Field } from '@/ui/Field';

import { SpeakingExercise } from './SpeakingExercise';

export const FIRST_STEPS_TYPES = ['single_choice', 'fill_gap', 'match', 'true_false', 'order', 'word_builder', 'writing'] as const;

interface Props {
  exercise: Exercise;
  locked: boolean;
  submitting: boolean;
  onSubmit: (answer: ExerciseAnswer) => void;
  /** Listening fallback: the server records the reveal and returns the spoken text. */
  reveal?: () => Promise<string>;
  /** Button text; tests say "Answer" because nothing is checked until the end. */
  submitLabel?: string;
}

/** FIRST STEPS exercise types (server DTOs: localized instruction, never the answer). */
export function FirstStepsExercise({ exercise: ex, locked, submitting, onSubmit, reveal, submitLabel }: Props) {
  const { i18n } = useTranslation();
  const lang = i18n.language;
  const instruction = pick(ex.prompt.instruction as Loc, lang);
  const listening = ex.skill === 'listening';
  // Lesson tasks always carry `media` (maybe empty → honest fallback); video questions don't (the video is the audio).
  const audio = listening && ex.media !== undefined ? <AudioPanel media={ex.media} revealed={!!ex.text_fallback} reveal={reveal} /> : null;
  const common = { instruction, locked, submitting, onSubmit, audio, submitLabel };

  switch (ex.type) {
    case 'single_choice': case 'picture_choice': {
      const p = singleChoiceDto.safeParse(ex.prompt);
      return p.success ? <SingleChoice {...common} options={p.data.options} /> : <Unsupported />;
    }
    case 'fill_gap': {
      const p = fillGapDto.safeParse(ex.prompt);
      return p.success ? <SingleChoice {...common} options={p.data.options} sentence={pick(p.data.sentence, lang)} /> : <Unsupported />;
    }
    case 'true_false': {
      const p = trueFalseDto.safeParse(ex.prompt);
      return p.success ? <TrueFalse {...common} statement={pick(p.data.statement, lang)} /> : <Unsupported />;
    }
    case 'match': {
      const p = matchDto.safeParse(ex.prompt);
      return p.success ? <Match {...common} left={p.data.left} right={p.data.right} /> : <Unsupported />;
    }
    case 'order': case 'word_builder': {
      const p = tokensDto.safeParse(ex.prompt);
      return p.success ? <Tokens {...common} tokens={p.data.tokens} letters={ex.type === 'word_builder'} /> : <Unsupported />;
    }
    case 'writing': {
      const p = writingDto.safeParse(ex.prompt);
      return p.success ? <Writing {...common} maxChars={p.data.max_chars ?? 120} /> : <Unsupported />;
    }
    case 'speaking': {
      const p = openSpeakingDto.safeParse(ex.prompt);
      return p.success ? (
        <SpeakingExercise question={instruction} lang="en-US" locked={locked} submitting={submitting} onSubmit={onSubmit} listen={null} submitLabel={submitLabel} />
      ) : <Unsupported />;
    }
    default:
      return <Unsupported />;
  }
}

function Unsupported() {
  const { t } = useTranslation();
  return <AppText color={colors.errorText}>{t('lesson.unsupported')}</AppText>;
}

export type Item = { id: string; text: Loc };
export interface Common { instruction: string; locked: boolean; submitting: boolean; onSubmit: (a: ExerciseAnswer) => void; audio: React.ReactNode; submitLabel?: string }

function Header({ instruction, audio }: { instruction: string; audio: React.ReactNode }) {
  return (
    <>
      <AppText variant="title" accessibilityRole="header">{instruction}</AppText>
      {audio}
    </>
  );
}

export function SingleChoice({ instruction, audio, submitLabel, options, sentence, locked, submitting, onSubmit }: Common & { options: Item[]; sentence?: string }) {
  const { t, i18n } = useTranslation();
  const [choice, setChoice] = useState<string | null>(null);
  const chosen = options.find((o) => o.id === choice);
  const shown = sentence?.replace(/_{2,}/, chosen ? pick(chosen.text, i18n.language) : '___');
  return (
    <View style={styles.gap}>
      <Header instruction={instruction} audio={audio} />
      {shown ? <View style={styles.card}><AppText variant="heading" accessibilityLiveRegion="polite">{shown}</AppText></View> : null}
      <View accessibilityRole="radiogroup" style={styles.gapSm}>
        {options.map((o) => (
          <Chip key={o.id} label={pick(o.text, i18n.language)} selected={choice === o.id} disabled={locked} onPress={() => setChoice(o.id)} />
        ))}
      </View>
      {!locked ? <Button title={submitLabel ?? t('lesson.check')} disabled={!choice} loading={submitting} onPress={() => choice && onSubmit({ option_id: choice })} /> : null}
    </View>
  );
}

export function TrueFalse({ instruction, audio, submitLabel, statement, locked, submitting, onSubmit }: Common & { statement: string }) {
  const { t } = useTranslation();
  const [value, setValue] = useState<boolean | null>(null);
  return (
    <View style={styles.gap}>
      <Header instruction={instruction} audio={audio} />
      <View style={styles.card} accessibilityLabel={`${t('fs.statement')}: ${statement}`}>
        <AppText variant="heading">{statement}</AppText>
      </View>
      <View accessibilityRole="radiogroup" style={styles.row}>
        <View style={styles.flex}><Chip label={`✓ ${t('fs.true')}`} selected={value === true} disabled={locked} onPress={() => setValue(true)} /></View>
        <View style={styles.flex}><Chip label={`✕ ${t('fs.false')}`} selected={value === false} disabled={locked} onPress={() => setValue(false)} /></View>
      </View>
      {!locked ? <Button title={submitLabel ?? t('lesson.check')} disabled={value === null} loading={submitting} onPress={() => value !== null && onSubmit({ value })} /> : null}
    </View>
  );
}

/** Tap a left item, then a right item. Pairs are numbered so they are not shown by colour alone. */
export function Match({ instruction, audio, submitLabel, left, right, locked, submitting, onSubmit }: Common & { left: Item[]; right: Item[] }) {
  const { t, i18n } = useTranslation();
  const [active, setActive] = useState<string | null>(null);
  const [pairs, setPairs] = useState<[string, string][]>([]);
  const numOf = (id: string) => {
    const i = pairs.findIndex(([l, r]) => l === id || r === id);
    return i === -1 ? null : i + 1;
  };
  const pickRight = (rid: string) => {
    if (!active) return;
    setPairs((ps) => [...ps.filter(([l, r]) => l !== active && r !== rid), [active, rid]]);
    setActive(null);
  };
  const cell = (it: Item, side: 'l' | 'r') => {
    const n = numOf(it.id);
    const selected = side === 'l' && active === it.id;
    const label = pick(it.text, i18n.language);
    const state = selected ? t('fs.pairSelected') : n ? `${t('fs.paired')} ${n}` : '';
    return (
      <Pressable
        key={it.id} accessibilityRole="button" disabled={locked} accessibilityState={{ selected, disabled: locked }}
        accessibilityLabel={state ? `${label}, ${state}` : label}
        onPress={() => (side === 'l' ? setActive(it.id) : pickRight(it.id))}
        style={[styles.matchCell, selected && styles.matchActive, n !== null && styles.matchDone]}>
        <AppText variant="label" style={styles.flex}>{label}</AppText>
        {n !== null ? <AppText variant="label" color={colors.accentText}>{n}</AppText> : null}
      </Pressable>
    );
  };
  return (
    <View style={styles.gap}>
      <Header instruction={instruction} audio={audio} />
      <AppText variant="caption" color={colors.textMuted}>{t('fs.matchHint')}</AppText>
      <View style={styles.row}>
        <View style={[styles.flex, styles.gapSm]}>{left.map((it) => cell(it, 'l'))}</View>
        <View style={[styles.flex, styles.gapSm]}>{right.map((it) => cell(it, 'r'))}</View>
      </View>
      <AppText accessibilityLiveRegion="polite" color={colors.textMuted}>{t('fs.matchProgress', { done: pairs.length, total: left.length })}</AppText>
      {!locked ? (
        <View style={styles.row}>
          <Button kind="secondary" title={t('fs.matchReset')} disabled={pairs.length === 0} onPress={() => { setPairs([]); setActive(null); }} style={styles.flex} />
          <Button title={submitLabel ?? t('lesson.check')} disabled={pairs.length !== left.length} loading={submitting} style={styles.flex} onPress={() => onSubmit({ pairs })} />
        </View>
      ) : null}
    </View>
  );
}

export function Tokens({ instruction, audio, submitLabel, tokens, letters, locked, submitting, onSubmit }: Common & { tokens: Item[]; letters: boolean }) {
  const { t, i18n } = useTranslation();
  const [picked, setPicked] = useState<string[]>([]);
  const text = (id: string) => pick(tokens.find((x) => x.id === id)?.text, i18n.language);
  const built = picked.map(text).join(letters ? '' : ' ');
  const hint = letters ? t('fs.tapLetters') : t('lesson.tapWords');
  return (
    <View style={styles.gap}>
      <Header instruction={instruction} audio={audio} />
      <View style={styles.answerLine} accessibilityLabel={built || hint} accessibilityLiveRegion="polite">
        <AppText variant="heading">{built || ' '}</AppText>
      </View>
      <AppText variant="caption" color={colors.textMuted}>{hint}</AppText>
      <View style={styles.tokens}>
        {tokens.map((tok) => {
          const used = picked.includes(tok.id);
          const label = pick(tok.text, i18n.language);
          return (
            <Pressable
              key={tok.id} accessibilityRole="button" accessibilityState={{ disabled: used || locked }} accessibilityLabel={label}
              disabled={used || locked} onPress={() => setPicked((p) => [...p, tok.id])} style={[styles.token, used && styles.tokenUsed]}>
              <AppText variant="label">{label}</AppText>
            </Pressable>
          );
        })}
      </View>
      {!locked ? (
        <View style={styles.row}>
          <Button kind="secondary" title={t('lesson.clear')} onPress={() => setPicked([])} disabled={picked.length === 0} style={styles.flex} />
          <Button title={submitLabel ?? t('lesson.check')} disabled={picked.length !== tokens.length} loading={submitting} style={styles.flex}
            onPress={() => onSubmit({ token_ids: picked })} />
        </View>
      ) : null}
    </View>
  );
}

function Writing({ instruction, audio, submitLabel, maxChars, locked, submitting, onSubmit }: Common & { maxChars: number }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const ok = text.trim().length > 0;
  return (
    <View style={styles.gap}>
      <Header instruction={instruction} audio={audio} />
      <Field
        label={t('fs.writeLabel')} value={text} onChangeText={setText} editable={!locked} maxLength={maxChars}
        autoCapitalize="sentences" autoCorrect={false} multiline
      />
      <AppText variant="caption" color={colors.textMuted}>{t('fs.charsLeft', { n: maxChars - text.length })}</AppText>
      {!locked ? <Button title={submitLabel ?? t('lesson.check')} disabled={!ok} loading={submitting} onPress={() => onSubmit({ text: text.trim() })} /> : null}
    </View>
  );
}

/**
 * Private lesson audio (signed URL). Works without sound: "I can't listen" reveals the text through the server,
 * which records it, so the answer counts as practice only. Synthetic voices are labelled.
 */
export function AudioPanel({ media, revealed, reveal }: { media: MediaRef[]; revealed: boolean; reveal?: () => Promise<string> }) {
  const { t } = useTranslation();
  const audio = media.filter((m) => m.kind === 'audio');
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => stopMedia(), []);
  useEffect(() => {
    // A resumed lesson where the text was already revealed shows it again.
    if (revealed && reveal && text === null) void reveal().then(setText, () => undefined);
  }, [revealed, reveal, text]);

  const play = async (rate: number) => {
    setFailed(false);
    try {
      for (const a of audio.slice(0, 1)) await playMedia(a.path, rate);
    } catch {
      setFailed(true);
    }
  };
  const showText = async () => {
    if (!reveal) return;
    setBusy(true);
    try { setText(await reveal()); } catch { setFailed(true); } finally { setBusy(false); }
  };

  return (
    <View style={styles.listen}>
      {audio.length > 0 ? (
        <>
          <View style={styles.row}>
            <Button title={t('fs.play')} onPress={() => { void play(1); }} style={styles.flex} />
            <Button kind="secondary" title={t('fs.playSlow')} onPress={() => { void play(0.7); }} style={styles.flex} />
          </View>
          {audio.some((a) => a.synthetic) ? <AppText variant="caption" color={colors.textMuted}>{t('fs.audioSynthetic')}</AppText> : null}
        </>
      ) : <AppText color={colors.textMuted}>{t('fs.audioMissing')}</AppText>}
      {failed ? <AppText color={colors.errorText} accessibilityLiveRegion="polite">{t('fs.audioFailed')}</AppText> : null}
      {text !== null ? (
        <View style={styles.gapSm}>
          <AppText variant="heading" accessibilityLiveRegion="polite">{t('fs.fallbackText', { text })}</AppText>
          <AppText variant="caption" color={colors.textMuted}>{t('fs.fallbackNote')}</AppText>
        </View>
      ) : reveal ? (
        <Button kind="ghost" title={t('fs.cantListen')} loading={busy} onPress={() => { void showText(); }} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: spacing.lg },
  gapSm: { gap: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
  card: { backgroundColor: colors.surface, padding: spacing.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border },
  answerLine: { minHeight: minTouchTarget, borderBottomWidth: 2, borderBottomColor: colors.border, justifyContent: 'flex-end', paddingBottom: spacing.xs },
  tokens: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  token: {
    minHeight: minTouchTarget, minWidth: minTouchTarget, paddingHorizontal: spacing.lg, borderRadius: radius.md,
    backgroundColor: colors.surfaceHigh, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center',
  },
  tokenUsed: { opacity: 0.3 },
  matchCell: {
    minHeight: minTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.md,
    borderRadius: radius.md, borderWidth: 2, borderColor: colors.border, backgroundColor: colors.surface,
  },
  matchActive: { borderColor: colors.primary },
  matchDone: { borderColor: colors.accent, backgroundColor: colors.surfaceHigh },
  listen: { gap: spacing.sm, backgroundColor: colors.surface, padding: spacing.md, borderRadius: radius.lg },
});
