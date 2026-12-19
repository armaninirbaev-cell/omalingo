import type { HomeResponse } from '@omalingo/domain';
import { colors, spacing } from '@omalingo/design-tokens';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { api } from '@/lib/api';
import { errorKey } from '@/lib/errors';
import { invalidateProgress, qk } from '@/lib/queries';
import { AppText } from '@/ui/AppText';
import { Card } from '@/ui/Card';
import { Chip } from '@/ui/Chip';

/**
 * Language profiles (spec §3): one account and hero, separate progress per language.
 * Only languages marked 'available' (with a published course) can be started; the rest are shown honestly as "coming soon".
 */
export function LanguagesCard({ home }: { home: HomeResponse }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const langs = useQuery({ queryKey: qk.languages, queryFn: api.languages });
  const switchLang = useMutation({
    mutationFn: api.setActiveLanguage,
    onSuccess: () => invalidateProgress(qc),
  });

  const owned = new Map(home.languages.map((l) => [l.code, l]));
  const all = langs.data ?? home.languages.map((l) => ({ code: l.code, name_native: l.code.toUpperCase(), status: 'available' as const }));
  const visible = all.filter((l) => l.status !== 'hidden' || owned.has(l.code));

  return (
    <Card>
      <AppText variant="heading">{t('profile.languages')}</AppText>
      <AppText variant="caption" color={colors.textMuted}>{t('profile.languagesHint')}</AppText>
      <View accessibilityRole="radiogroup" style={{ gap: spacing.sm }}>
        {visible.map((l) => {
          const p = owned.get(l.code);
          const active = home.profile.active_language === l.code;
          const sub = p
            ? [
                active ? t('profile.languageActive') : null,
                p.cefr ? t('profile.cefr', { level: p.cefr }) : t('profile.cefrNotAssessed'),
                t('profile.languageXp', { xp: p.xp }),
              ].filter(Boolean).join(' · ')
            : l.status === 'available' ? t('profile.languageStart') : t('profile.languageComingSoon');
          const enabled = !active && !switchLang.isPending && (p != null || l.status === 'available');
          return (
            <Chip key={l.code} label={`${l.name_native} (${l.code.toUpperCase()})`} sublabel={sub} selected={active}
              disabled={!enabled && !active} onPress={() => { if (enabled) switchLang.mutate(l.code); }} />
          );
        })}
      </View>
      {switchLang.isError ? <AppText color={colors.errorText} accessibilityRole="alert">{t(errorKey(switchLang.error))}</AppText> : null}
    </Card>
  );
}
