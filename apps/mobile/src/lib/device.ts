import { getCalendars } from 'expo-localization';

/** IANA time zone of the device (used for the daily reset and streak). */
export function deviceTimeZone(): string {
  try {
    return getCalendars()[0]?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
  } catch {
    return 'UTC';
  }
}
