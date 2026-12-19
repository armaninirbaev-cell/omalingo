import { type LessonContent, type LessonStyle, LESSON_STYLES } from '@omalingo/domain';
import { colors, spacing } from '@omalingo/design-tokens';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { api } from '@/lib/api';
import { en, pick, styleLine } from '@/lib/localized';
import { useAuth } from '@/providers/AuthProvider';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Chip } from '@/ui/Chip';
import { Screen } from '@/ui/Screen';
import { InlineError } from '@/ui/StatusView';

const STYLE_LABEL = { classic: 'fs.styleClassic', fun: 'fs.styleFun', focus: 'fs.styleFocus' } as const;

/** FIRST STEPS lesson intro: goal, new words (English + RU/KK), rule with examples, lesson style. */
export function LessonIntro({ content, style, onStyle, testMode, resumed, onStart, lessonId }: {
  content: LessonContent; style: LessonStyle; onStyle: (s: LessonStyle) => void;
  testMode: boolean; resumed: boolean; onStart: () => void; lessonId?: string;
}) {
  const { t, i18n } = useTranslation();
  const { session } = useAuth();
  const [error, setError] = useState<unknown>(null);
  const lang = i18n.language;
  const opening = styleLine(content.styles, style, 'opening', lang);

  const choose = (s: LessonStyle) => {
    onStyle(s);
    setError(null);
    if (session) api.setLessonStyle(s, session.user.id).catch(setError);
  };

  return (
    <Screen footer={<Button title={resumed ? t('fs.resume') : t('fs.start')} onPress={onStart} />}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Button kind="ghost" title="✕" accessibilityLabel={t('lesson.quit')} onPress={() => router.back()} style={{ paddingHorizontal: spacing.sm }} />
        <AppText variant="caption" color={colors.textMuted} style={{ flex: 1 }}>{t('fs.introTitle')}</AppText>
      </View>
      <AppText variant="display" accessibilityRole="header">{en(content.title) || pick(content.title, lang)}</AppText>
      <AppText color={colors.textMuted}>{pick(content.title, lang)}</AppText>
      {testMode ? <AppText color={colors.accentText}>{t('fs.testMode')}</AppText> : null}
      {resumed ? <AppText color={colors.accentText} accessibilityRole="alert">{t('fs.resumedNote')}</AppText> : null}

      <Card>
        <AppText variant="label" color={colors.textMuted}>{t('fs.goal')}</AppText>
        <AppText variant="heading">{opening ?? pick(content.goal, lang)}</AppText>
      </Card>

      {content.vocabulary?.length ? (
        <Card>
          <AppText variant="label" color={colors.textMuted}>{t('fs.words')}</AppText>
          {content.vocabulary.map((v) => (
            <View key={v.id} accessible accessibilityLabel={`${en(v.text)} — ${pick(v.text, lang)}`} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
              <AppText variant="heading">{en(v.text)}</AppText>
              <AppText color={colors.textMuted}>— {pick(v.text, lang)}</AppText>
            </View>
          ))}
        </Card>
      ) : null}

      {content.grammar ? (
        <Card>
          <AppText variant="label" color={colors.textMuted}>{t('fs.rule')}</AppText>
          <AppText>{pick(content.grammar.explanation, lang)}</AppText>
          {content.grammar.examples?.length ? (
            <View style={{ gap: spacing.xs, marginTop: spacing.sm }}>
              <AppText variant="label" color={colors.textMuted}>{t('fs.examples')}</AppText>
              {content.grammar.examples.map((ex, i) => (
                <AppText key={i}><AppText variant="label">{en(ex)}</AppText> — {pick(ex, lang)}</AppText>
              ))}
            </View>
          ) : null}
        </Card>
      ) : null}

      {lessonId ? (
        <Button kind="secondary" title={t('fs.askOmarito')}
          onPress={() => router.push({ pathname: '/tutor', params: { lessonId, lessonTitle: en(content.title) || pick(content.title, lang) } })} />
      ) : null}

      {content.styles?.length ? (
        <Card>
          <AppText variant="label" color={colors.textMuted}>{t('fs.style')}</AppText>
          <View accessibilityRole="radiogroup" style={{ gap: spacing.sm }}>
            {LESSON_STYLES.map((s) => (
              <Chip key={s} label={t(STYLE_LABEL[s])} selected={style === s} onPress={() => choose(s)} />
            ))}
          </View>
        </Card>
      ) : null}
      <InlineError error={error} />
      <AppText variant="caption" color={colors.textMuted}>{t('fs.draftNote')}</AppText>
    </Screen>
  );
}
