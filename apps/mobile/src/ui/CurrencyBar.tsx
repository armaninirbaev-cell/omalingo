import { colors, radius, spacing } from '@omalingo/design-tokens';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { AppText } from './AppText';

/** XP + Lingo + Streak. Each pill has an icon AND a text label (colour is never the only signal). */
export function CurrencyBar({ xp, lingo, streak }: { xp: number; lingo: number; streak: number }) {
  const { t, i18n } = useTranslation();
  const fmt = (n: number) => n.toLocaleString(i18n.language);
  return (
    <View style={styles.row} accessible accessibilityLabel={`${t('common.xp')} ${xp}, ${t('common.lingo')} ${lingo}, ${t('common.streakDays', { count: streak })}`}>
      <Pill icon="✦" text={`${fmt(xp)} ${t('common.xp')}`} color={colors.xp} />
      <Pill icon="◆" text={`${fmt(lingo)} ${t('common.lingo')}`} color={colors.lingo} />
      <Pill icon="🔥" text={t('common.streakDays', { count: streak })} color={colors.streak} />
    </View>
  );
}

function Pill({ icon, text, color }: { icon: string; text: string; color: string }) {
  return (
    <View style={styles.pill}>
      <AppText variant="label" color={color}>{icon} {text}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  pill: { backgroundColor: colors.surface, borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderWidth: 1, borderColor: colors.border },
});
