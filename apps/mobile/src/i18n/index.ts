import { getLocales } from 'expo-localization';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import en from './en';
import kk from './kk';
import ru from './ru';

/** Interface languages with full translations. Other learnable languages are NOT interface languages yet. */
export const UI_LOCALES = ['ru', 'kk', 'en'] as const;
export type UiLocale = (typeof UI_LOCALES)[number];

export function deviceUiLocale(): UiLocale {
  const code = getLocales()[0]?.languageCode ?? 'en';
  return (UI_LOCALES as readonly string[]).includes(code) ? (code as UiLocale) : 'en';
}

// eslint-disable-next-line import/no-named-as-default-member -- i18next's documented API
void i18n.use(initReactI18next).init({
  resources: { ru: { translation: ru }, kk: { translation: kk }, en: { translation: en } },
  lng: deviceUiLocale(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false,
});

export default i18n;
