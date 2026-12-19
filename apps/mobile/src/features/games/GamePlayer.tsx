import type { ExerciseAnswer, GameAnswer, GameRound, StartGameResponse, SubmitGameRoundResponse, CompleteGameResponse } from '@omalingo/domain';
import { colors, spacing } from '@omalingo/design-tokens';
import { router } from 'expo-router';
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { AudioPanel, type Item, Match, SingleChoice, Tokens, TrueFalse } from '@/features/lesson/FirstStepsExercise';
import { type Loc, pick } from '@/lib/localized';
import { signedMediaUrl } from '@/lib/media';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { ProgressBar } from '@/ui/ProgressBar';
import { Screen } from '@/ui/Screen';
import { InlineError } from '@/ui/StatusView';

/** Games that need media; without the files they are honestly shown as unavailable. */
const NEEDS_MEDIA = new Set(['sound_hunter', 'guess_the_picture']);

interface Props {
  data: StartGameResponse;
  submit: (round: number, answer: GameAnswer) => Promise<SubmitGameRoundResponse>;
  complete: () => Promise<CompleteGameResponse>;
  /** Sound Hunter text fallback for a round; the server records it. */
  reveal?: (round: number) => Promise<string>;
  onAgain: () => void;
}

/** Server-graded 2D mini-game: no engine, no timer unless the game requires one, works without sound. */
export function GamePlayer({ data, submit, complete, reveal, onAgain }: Props) {
  const { t, i18n } = useTranslation();
  const { game } = data;
  const rounds = game.rounds;
  const [index, setIndex] = useState(() => {
    const i = rounds.findIndex((r) => !r.answered);
    return i === -1 ? rounds.length : i;
  });
  const [feedback, setFeedback] = useState<SubmitGameRoundResponse | null>(null);
  const [result, setResult] = useState<CompleteGameResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const inFlight = useRef(false);
  const name = t(`games.names.${game.type}`);
  const skill = t(`games.skills.${game.skill as 'grammar'}`, { defaultValue: game.skill });

  const guard = async (fn: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(e); } finally { inFlight.current = false; setBusy(false); }
  };
  const onAnswer = (a: GameAnswer) => guard(async () => setFeedback(await submit(index, a)));
  const onFinish = () => guard(async () => setResult(await complete()));

  const header = (
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Button kind="ghost" title="✕" accessibilityLabel={t('lesson.quit')} onPress={() => router.back()} style={{ paddingHorizontal: spacing.sm }} />
        <View style={{ flex: 1 }}>
          <ProgressBar value={Math.min(index, rounds.length)} max={rounds.length}
            label={t('games.round', { n: Math.min(index + 1, rounds.length), total: rounds.length })} />
        </View>
      </View>
      <AppText variant="title" accessibilityRole="header">🎮 {name}</AppText>
      <AppText variant="caption" color={colors.textMuted}>{t('games.skill', { skill })} · {t('games.practice')}</AppText>
      {!game.timer_required ? <AppText variant="caption" color={colors.textMuted}>{t('games.noTimer')}</AppText> : null}
    </View>
  );

  if (result) {
    return (
      <Screen footer={
        <View style={{ gap: spacing.sm }}>
          <Button title={t('games.toLesson')} onPress={() => router.back()} />
          <Button kind="secondary" title={t('games.again')} onPress={onAgain} />
        </View>}>
        <AppText variant="display" accessibilityRole="header" style={{ textAlign: 'center', marginTop: spacing.xl }}>{t('games.resultTitle')}</AppText>
        <AppText variant="heading" style={{ textAlign: 'center' }}>{t('games.result', { correct: result.correct, total: result.total })}</AppText>
        <AppText color={colors.textMuted} style={{ textAlign: 'center' }}>{t('games.practice')}</AppText>
      </Screen>
    );
  }

  const missingMedia = NEEDS_MEDIA.has(game.type) && rounds.some((r) => !r.media?.length);
  if (missingMedia) {
    return (
      <Screen footer={<Button title={t('common.back')} onPress={() => router.back()} />}>
        {header}
        <Card><AppText>{t('games.unavailable')}</AppText></Card>
      </Screen>
    );
  }

  if (index >= rounds.length) {
    return (
      <Screen footer={<Button title={t('games.finish')} loading={busy} onPress={onFinish} />}>
        {header}
        <InlineError error={error} />
      </Screen>
    );
  }

  const round = rounds[index]!;
  return (
    <Screen
      footer={feedback ? (
        <View style={{ gap: spacing.sm }} accessibilityLiveRegion="assertive">
          <AppText variant="heading" color={feedback.is_correct ? colors.success : colors.errorText} accessibilityRole="alert">
            {feedback.is_correct ? `✓ ${t('lesson.correct')}` : `✕ ${t('lesson.incorrect')}`}
          </AppText>
          {!feedback.is_correct ? (
            <AppText>{t('games.correctOrder', { text: describeAnswer(round, feedback.correct_answer, i18n.language, [t('fs.true'), t('fs.false')]) })}</AppText>
          ) : null}
          <Button title={index + 1 < rounds.length ? t('games.next') : t('games.finish')}
            onPress={() => { setFeedback(null); setIndex((i) => i + 1); }} />
        </View>
      ) : undefined}>
      {header}
      <RoundView key={index} type={game.type} round={round}
        reveal={reveal ? () => reveal(index) : undefined} locked={!!feedback} submitting={busy} onAnswer={(a) => { void onAnswer(a); }} />
      <InlineError error={error} />
    </Screen>
  );
}

function RoundView({ type, round, reveal, locked, submitting, onAnswer }: {
  type: StartGameResponse['game']['type']; round: GameRound; reveal?: () => Promise<string>; locked: boolean; submitting: boolean; onAnswer: (a: GameAnswer) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const common = { locked, submitting, audio: null as React.ReactNode };
  const adapt = (a: ExerciseAnswer) => {
    if ('option_id' in a) onAnswer({ option_id: a.option_id });
    else if ('value' in a) onAnswer({ value: a.value });
    else if ('token_ids' in a) onAnswer({ order: a.token_ids });
    else if ('pairs' in a) onAnswer({ pairs: a.pairs });
  };
  switch (type) {
    case 'quick_quiz':
      return <SingleChoice {...common} instruction={pick(round.prompt as Loc, lang)} options={(round.options ?? []) as Item[]} onSubmit={adapt} />;
    case 'sound_hunter':
      return <SingleChoice {...common} audio={<AudioPanel media={round.media ?? []} revealed={false} reveal={reveal} />}
        instruction={t('games.listenHint')} options={(round.options ?? []) as Item[]} onSubmit={adapt} />;
    case 'guess_the_picture':
      return <SingleChoice {...common} audio={<RoundImage path={round.media?.[0]?.path} />}
        instruction={t('games.pictureHint')} options={(round.options ?? []) as Item[]} onSubmit={adapt} />;
    case 'true_false':
      return <TrueFalse {...common} instruction={t('fs.statement')} statement={pick(round.statement as Loc, lang)} onSubmit={adapt} />;
    case 'word_puzzle': case 'sentence_puzzle':
      return <Tokens {...common} instruction={type === 'word_puzzle' ? t('fs.tapLetters') : t('lesson.tapWords')}
        tokens={(round.tokens ?? []) as Item[]} letters={type === 'word_puzzle'} onSubmit={adapt} />;
    case 'memory': case 'word_match':
      return <Match {...common} instruction={t('games.memoryHint')} left={(round.left ?? []) as Item[]} right={(round.right ?? []) as Item[]} onSubmit={adapt} />;
    default:
      return <AppText color={colors.errorText}>{t('lesson.unsupported')}</AppText>;
  }
}

/** Correct answer in visible words (the server sends ids after the round is answered). */
export function describeAnswer(round: GameRound, c: Record<string, unknown>, lang: string, yesNo: [string, string]): string {
  const txt = (list: GameRound['options'], id: unknown) => pick(list?.find((o) => o.id === id)?.text as Loc, lang) || String(id);
  if (typeof c.text === 'string') return c.text;
  if (typeof c.value === 'boolean') return c.value ? yesNo[0] : yesNo[1];
  if (c.option_id !== undefined) return txt(round.options, c.option_id);
  if (Array.isArray(c.pairs)) return (c.pairs as [string, string][]).map(([l, r]) => `${txt(round.left, l)} — ${txt(round.right, r)}`).join('; ');
  return '';
}

/** Private picture via a signed URL. Decorative alt text would give the answer away, so the label is neutral. */
function RoundImage({ path }: { path?: string }) {
  const { t } = useTranslation();
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { if (path) signedMediaUrl(path).then(setUri, () => setFailed(true)); }, [path]);
  if (failed || !path) return <AppText color={colors.errorText}>{t('games.unavailable')}</AppText>;
  return uri ? <Image source={{ uri }} style={{ width: '100%', aspectRatio: 1, borderRadius: 16 }} contentFit="contain" accessibilityLabel="?" /> : null;
}
