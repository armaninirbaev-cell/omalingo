import { colors, radius, spacing } from '@omalingo/design-tokens';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { type Cue, cueAt } from '@/lib/vtt';
import { AppText } from '@/ui/AppText';

/** The native player (expo-video) with our own caption line. Loaded only when the native module exists. */
export function LoadedVideo({ uri, title, cues }: { uri: string; title: string; cues: Cue[] }) {
  const { t } = useTranslation();
  const player = useVideoPlayer(uri, (p) => { p.timeUpdateEventInterval = 0.25; });
  const { currentTime } = useEvent(player, 'timeUpdate', { currentTime: 0, currentLiveTimestamp: null, currentOffsetFromLive: null, bufferedPosition: 0 });
  const { status } = useEvent(player, 'statusChange', { status: player.status });
  const cue = cues.length ? cueAt(cues, currentTime) : null;
  return (
    <View style={{ gap: spacing.sm }}>
      <VideoView player={player} style={styles.frame} nativeControls contentFit="contain" accessibilityLabel={title} />
      {status === 'error' ? <AppText color={colors.errorText}>{t('cinema.loadFailed')}</AppText> : null}
      <View style={styles.caption} accessibilityLiveRegion="polite">
        <AppText variant="heading" style={{ textAlign: 'center' }}>{cue?.text ?? ' '}</AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { width: '100%', aspectRatio: 16 / 9, borderRadius: radius.lg, backgroundColor: colors.surface, overflow: 'hidden' },
  caption: { minHeight: 56, justifyContent: 'center', paddingHorizontal: spacing.sm, backgroundColor: colors.surface, borderRadius: radius.md },
});
