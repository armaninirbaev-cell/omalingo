import { type Exercise, type StartVideoResponse, type SubtitleLocale, SUBTITLE_LOCALES } from '@omalingo/domain';
import { colors, radius, spacing } from '@omalingo/design-tokens';
import { useEvent } from 'expo';
import { router } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { PracticePlayer } from '@/features/lesson/PracticePlayer';
import { api } from '@/lib/api';
import { pick } from '@/lib/localized';
import { signedMediaUrl } from '@/lib/media';
import { type Cue, cueAt, parseVtt } from '@/lib/vtt';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Chip } from '@/ui/Chip';
import { Screen } from '@/ui/Screen';

/** Video questions use the lesson player; ids are synthetic because the server addresses them by index. */
const questionId = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

/**
 * FIRST STEPS cinema: private video (signed URL), our own captions from EN/RU/KK VTT (off by default during listening),
 * a full scene transcript so it works without sound, then the server-graded questions. Practice only: no XP.
 */
export function CinemaPlayer({ data, onAgain }: { data: StartVideoResponse; onAgain: () => void }) {
  const { t, i18n } = useTranslation();
  const [phase, setPhase] = useState<'watch' | 'questions'>(() => (data.questions.some((q) => q.answered) ? 'questions' : 'watch'));
  const [subs, setSubs] = useState<SubtitleLocale | null>(null);
  const exercises = useMemo<Exercise[]>(() => data.questions.map((q) => ({
    id: questionId(q.index), type: q.type, skill: q.skill, prompt: q.prompt, hint: null, answered: q.answered, is_correct: q.is_correct,
  })), [data.questions]);

  if (phase === 'questions') {
    return (
      <PracticePlayer
        title={data.video.title}
        intro={t('cinema.practice')}
        exercises={exercises}
        submit={(id, answer) => api.submitVideoAnswer(data.attempt_id, exercises.findIndex((e) => e.id === id), answer, subs)}
        complete={() => api.completeVideo(data.attempt_id)}
        renderResult={(r) => (
          <Screen footer={
            <View style={{ gap: spacing.sm }}>
              <Button title={t('cinema.done')} onPress={() => router.back()} />
              <Button kind="secondary" title={t('cinema.rewatch')} onPress={onAgain} />
            </View>}>
            <AppText variant="display" accessibilityRole="header" style={{ textAlign: 'center', marginTop: spacing.xl }}>{t('cinema.resultTitle')}</AppText>
            <AppText variant="heading" style={{ textAlign: 'center' }}>{t('cinema.result', { correct: r.correct, total: r.total })}</AppText>
            <AppText color={colors.textMuted} style={{ textAlign: 'center' }}>{t('cinema.practice')}</AppText>
          </Screen>
        )}
      />
    );
  }

  return (
    <Screen footer={data.questions.length ? (
      <Button title={t('cinema.questions', { count: data.questions.length })} onPress={() => setPhase('questions')} />
    ) : undefined}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Button kind="ghost" title="✕" accessibilityLabel={t('lesson.quit')} onPress={() => router.back()} style={{ paddingHorizontal: spacing.sm }} />
        <AppText variant="title" accessibilityRole="header" style={{ flex: 1 }}>🎬 {data.video.title}</AppText>
      </View>
      {data.video.brief ? <AppText color={colors.textMuted}>{pick(data.video.brief, i18n.language)}</AppText> : null}
      <Video data={data} subs={subs} />
      <AppText variant="caption" color={colors.textMuted}>{t('cinema.synthetic')}</AppText>

      <Card>
        <AppText variant="label" color={colors.textMuted}>{t('cinema.subtitles')}</AppText>
        <View accessibilityRole="radiogroup" style={styles.row}>
          <Chip label={t('cinema.off')} selected={subs === null} onPress={() => setSubs(null)} />
          {SUBTITLE_LOCALES.filter((l) => data.video.subtitles.some((s) => s.locale === l)).map((l) => (
            <Chip key={l} label={l.toUpperCase()} selected={subs === l} onPress={() => setSubs(l)} />
          ))}
        </View>
        <AppText variant="caption" color={colors.textMuted}>{t('cinema.subtitlesNote')}</AppText>
      </Card>
      <Transcript data={data} />
    </Screen>
  );
}

function useCues(data: StartVideoResponse, locale: SubtitleLocale | null): Cue[] {
  const [loaded, setLoaded] = useState<{ path: string; cues: Cue[] } | null>(null);
  const path = locale ? data.video.subtitles.find((s) => s.locale === locale)?.path : undefined;
  useEffect(() => {
    let alive = true;
    if (!path) return;
    signedMediaUrl(path).then((u) => fetch(u)).then((r) => r.text())
      .then((txt) => { if (alive) setLoaded({ path, cues: parseVtt(txt) }); }).catch(() => undefined);
    return () => { alive = false; };
  }, [path]);
  return path && loaded?.path === path ? loaded.cues : [];
}

function Video({ data, subs }: { data: StartVideoResponse; subs: SubtitleLocale | null }) {
  const { t } = useTranslation();
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const path = data.video.file?.path;
  useEffect(() => {
    if (path) signedMediaUrl(path).then(setUri, () => setFailed(true));
  }, [path]);
  if (!path) return <Card><AppText>{t('cinema.noVideo')}</AppText></Card>;
  if (failed) return <Card><AppText color={colors.errorText}>{t('cinema.loadFailed')}</AppText></Card>;
  if (!uri) return <View style={styles.frame} />;
  return <LoadedVideo uri={uri} data={data} subs={subs} />;
}

function LoadedVideo({ uri, data, subs }: { uri: string; data: StartVideoResponse; subs: SubtitleLocale | null }) {
  const { t } = useTranslation();
  const player = useVideoPlayer(uri, (p) => { p.timeUpdateEventInterval = 0.25; });
  const { currentTime } = useEvent(player, 'timeUpdate', { currentTime: 0, currentLiveTimestamp: null, currentOffsetFromLive: null, bufferedPosition: 0 });
  const { status } = useEvent(player, 'statusChange', { status: player.status });
  const cues = useCues(data, subs);
  const cue = subs ? cueAt(cues, currentTime) : null;
  return (
    <View style={{ gap: spacing.sm }}>
      <VideoView player={player} style={styles.frame} nativeControls contentFit="contain" accessibilityLabel={data.video.title} />
      {status === 'error' ? <AppText color={colors.errorText}>{t('cinema.loadFailed')}</AppText> : null}
      <View style={styles.caption} accessibilityLiveRegion="polite">
        <AppText variant="heading" style={{ textAlign: 'center' }}>{cue?.text ?? ' '}</AppText>
      </View>
    </View>
  );
}

/** Whole scene as text in the chosen language (EN by default): works without sound and for screen readers. */
function Transcript({ data }: { data: StartVideoResponse }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const locale: SubtitleLocale = 'en';
  const cuesEn = useCues(data, open ? locale : null);
  const ui = (i18n.language.startsWith('kk') ? 'kk' : 'ru') as SubtitleLocale;
  const cuesUi = useCues(data, open ? ui : null);
  return (
    <Card>
      <Button kind="ghost" title={open ? t('cinema.transcriptHide') : t('cinema.transcriptShow')} onPress={() => setOpen((o) => !o)} />
      {open ? cuesEn.map((c, i) => (
        <View key={i} style={{ gap: 2 }}>
          <AppText variant="label">{c.text}</AppText>
          {cuesUi[i] ? <AppText color={colors.textMuted}>{cuesUi[i]!.text}</AppText> : null}
        </View>
      )) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  frame: { width: '100%', aspectRatio: 16 / 9, borderRadius: radius.lg, backgroundColor: colors.surface, overflow: 'hidden' },
  caption: { minHeight: 56, justifyContent: 'center', paddingHorizontal: spacing.sm, backgroundColor: colors.surface, borderRadius: radius.md },
});
