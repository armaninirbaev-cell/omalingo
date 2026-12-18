import { colors } from '@omalingo/design-tokens';
import { Tabs } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { type ColorValue, Text } from 'react-native';

const icon = (glyph: string) =>
  function TabIcon({ color }: { color: ColorValue }) {
    return <Text style={{ color, fontSize: 20 }} accessible={false}>{glyph}</Text>;
  };

/** Full-product nav is Home / Journey / AI / Shop / Profile; in MVP Shop is replaced by working Missions (spec §13). */
export default function TabsLayout() {
  const { t } = useTranslation();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.accentText,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: { backgroundColor: colors.backgroundRaised, borderTopColor: colors.border },
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
      }}>
      <Tabs.Screen name="index" options={{ title: t('tabs.home'), tabBarIcon: icon('⌂') }} />
      <Tabs.Screen name="journey" options={{ title: t('tabs.journey'), tabBarIcon: icon('🗺') }} />
      <Tabs.Screen name="tutor" options={{ title: t('tabs.tutor'), tabBarIcon: icon('✧') }} />
      <Tabs.Screen name="missions" options={{ title: t('tabs.missions'), tabBarIcon: icon('◎') }} />
      <Tabs.Screen name="profile" options={{ title: t('tabs.profile'), tabBarIcon: icon('🐆') }} />
    </Tabs>
  );
}
