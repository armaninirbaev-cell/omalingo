import type { EvolutionStage } from '@omalingo/domain';
import { colors, radius, spacing } from '@omalingo/design-tokens';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { AppText } from './AppText';

const STAGE_SIZE: Record<EvolutionStage, number> = { CUB: 72, SCOUT: 84, EXPLORER: 96, VOYAGER: 108, GUARDIAN: 120, LEGEND: 132 };

/**
 * PLACEHOLDER hero visual. The approved snow-leopard model (3D/Rive) is an OPEN item (spec §21).
 * Rendered as an emblem with a visible "placeholder" badge so it is never mistaken for final art.
 */
export function Leopard({ stage, name, size = 'md' }: { stage: EvolutionStage; name: string; size?: 'sm' | 'md' }) {
  const { t } = useTranslation();
  const d = STAGE_SIZE[stage] * (size === 'sm' ? 0.6 : 1);
  return (
    <View style={styles.wrap} accessible accessibilityLabel={`${name}, ${t(`stages.${stage}`)}`}>
      <View style={[styles.circle, { width: d + 24, height: d + 24, borderRadius: (d + 24) / 2 }]}>
        <AppText style={{ fontSize: d * 0.6, lineHeight: d * 0.75 }} accessible={false}>🐆</AppText>
      </View>
      {size === 'md' ? (
        <>
          <AppText variant="heading">{name}</AppText>
          <AppText variant="label" color={colors.accentText}>{stage} · {t(`stages.${stage}`)}</AppText>
          <View style={styles.badge}><AppText variant="caption" color={colors.textMuted}>{t('common.placeholderBadge')}</AppText></View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: spacing.xs },
  circle: { backgroundColor: colors.surfaceHigh, borderWidth: 2, borderColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  badge: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.pill, paddingHorizontal: spacing.sm },
});
