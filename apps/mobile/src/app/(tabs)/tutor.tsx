import type { AiTutorResponse } from '@omalingo/domain';
import { colors, radius, spacing } from '@omalingo/design-tokens';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { api } from '@/lib/api';
import { useHome } from '@/lib/queries';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Field } from '@/ui/Field';
import { Screen } from '@/ui/Screen';

interface Msg { role: 'user' | 'assistant'; content: string; testMode?: boolean }

/**
 * Text tutor. Opened from a lesson it is grounded in that lesson (D44: the server loads the lesson intro,
 * the app only passes its id). Conversation lives only on the device.
 */
export default function Tutor() {
  const { t } = useTranslation();
  const home = useHome();
  const params = useLocalSearchParams<{ lessonId?: string; lessonTitle?: string }>();
  const fromParams = () => (params.lessonId ? { id: params.lessonId, title: params.lessonTitle ?? '' } : null);
  const [topic, setTopic] = useState<{ id: string; title: string } | null>(fromParams);
  const [seenLesson, setSeenLesson] = useState(params.lessonId);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<AiTutorResponse | null>(null);
  if (params.lessonId !== seenLesson) {
    // Opened from another lesson: a new conversation about it (state adjusted during render, no effect).
    setSeenLesson(params.lessonId);
    if (params.lessonId) { setTopic(fromParams()); setMessages([]); setStatus(null); }
  }

  const send = async () => {
    const text = input.trim();
    if (!text) return;
    setBusy(true);
    setInput('');
    const history = messages.slice(-6).map(({ role, content }) => ({ role, content }));
    setMessages((m) => [...m, { role: 'user', content: text }]);
    void api.track('ai_session_started');
    const language = home.data?.profile.active_language ?? 'en';
    const res = await api.askTutor(topic
      ? { message: text, language, mode: 'lesson', lesson_id: topic.id, history }
      : { message: text, language, mode: 'explain', history });
    setStatus(res);
    if (res.status === 'ok' && res.reply) {
      setMessages((m) => [...m, { role: 'assistant', content: res.reply!, testMode: res.is_test_mode }]);
      void api.track('ai_session_completed');
    } else {
      void api.track('ai_session_failed', { reason: res.reason ?? res.status });
    }
    setBusy(false);
  };

  return (
    <Screen
      footer={
        <View style={{ gap: spacing.sm }}>
          <Field label={t('tutor.placeholder')} value={input} onChangeText={setInput} maxLength={600} multiline editable={!busy} />
          <Button title={t('tutor.send')} loading={busy} disabled={!input.trim()} onPress={send} />
        </View>
      }>
      <AppText variant="title" accessibilityRole="header">{t('tutor.title')}</AppText>
      <AppText color={colors.textMuted}>{t('tutor.subtitle')}</AppText>
      <Card><AppText variant="caption" color={colors.textMuted}>ⓘ {t('tutor.disclosure')} {t('tutor.privacy')}</AppText></Card>

      {topic ? (
        <Card>
          <AppText variant="heading">📘 {t('tutor.topic', { title: topic.title })}</AppText>
          <AppText variant="caption" color={colors.textMuted}>{t('tutor.topicNote')}</AppText>
          <Button kind="ghost" title={t('tutor.clearTopic')} onPress={() => { setTopic(null); setMessages([]); setStatus(null); router.setParams({ lessonId: undefined, lessonTitle: undefined }); }} />
        </Card>
      ) : null}

      {status?.reason === 'assessment_in_progress'
        ? <AppText accessibilityRole="alert" color={colors.errorText}>{t('tutor.paused')}</AppText>
        : status?.status === 'unavailable' || status?.status === 'error'
          ? <AppText accessibilityRole="alert" color={colors.errorText}>{t('tutor.unavailable')}</AppText> : null}
      {status?.status === 'limited' ? <AppText accessibilityRole="alert" color={colors.errorText}>{t('tutor.limited', { used: status.used ?? 0, limit: status.limit ?? 0 })}</AppText> : null}

      {messages.length === 0 ? <AppText color={colors.textMuted}>{topic ? t('tutor.emptyLesson') : t('tutor.empty')}</AppText> : null}
      {messages.map((m, i) => (
        <View key={i} style={{
          alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start', maxWidth: '88%', padding: spacing.md, borderRadius: radius.lg,
          backgroundColor: m.role === 'user' ? colors.primary : colors.surface, gap: spacing.xs,
        }}>
          <AppText>{m.content}</AppText>
          {m.testMode ? <AppText variant="caption" color={colors.lingo}>{t('tutor.testMode')}</AppText> : null}
        </View>
      ))}
    </Screen>
  );
}
