import type { HomeResponse } from '@omalingo/domain';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import i18n from '@/i18n';
import { api } from '@/lib/api';

import { LanguagesCard } from './LanguagesCard';

jest.mock('@/lib/api', () => ({
  api: {
    languages: jest.fn(),
    setActiveLanguage: jest.fn(),
  },
}));
jest.mock('@/lib/queries', () => ({ qk: { languages: ['languages'] }, invalidateProgress: jest.fn().mockResolvedValue(undefined) }));
const mocked = api as jest.Mocked<typeof api>;

beforeAll(async () => { await i18n.changeLanguage('ru'); });
beforeEach(() => {
  mocked.languages.mockResolvedValue([
    { code: 'en', name_native: 'English', status: 'available' },
    { code: 'es', name_native: 'Español', status: 'available' },
    { code: 'kk', name_native: 'Қазақша', status: 'coming_soon' },
    { code: 'xx', name_native: 'Hidden', status: 'hidden' },
  ]);
  mocked.setActiveLanguage.mockReset();
});

const home = {
  profile: { active_language: 'en' },
  languages: [{ code: 'en', cefr: null, cefr_source: 'start_from_zero', xp: 12 }],
} as unknown as HomeResponse;

function wrap(ui: React.ReactElement) {
  // gcTime: Infinity → no garbage-collection timers left running after the test.
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe('LanguagesCard', () => {
  it('shows the active language, startable and coming-soon languages honestly', async () => {
    await wrap(<LanguagesCard home={home} />);
    const en = await screen.findByRole('radio', { name: /English \(EN\), изучаете сейчас · Уровень CEFR не определён · 12 XP/ });
    expect(en.props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByRole('radio', { name: 'Español (ES), начать' }).props.accessibilityState).toMatchObject({ disabled: false });
    expect(screen.getByRole('radio', { name: 'Қазақша (KK), скоро' }).props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.queryByText(/Hidden/)).toBeNull();
  });

  it('starts a new language through the server and never for coming-soon ones', async () => {
    mocked.setActiveLanguage.mockResolvedValueOnce({ added: true });
    await wrap(<LanguagesCard home={home} />);
    await fireEvent.press(await screen.findByRole('radio', { name: 'Қазақша (KK), скоро' }));
    expect(mocked.setActiveLanguage).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('radio', { name: 'Español (ES), начать' }));
    await waitFor(() => expect(mocked.setActiveLanguage).toHaveBeenCalledWith('es', expect.anything()));
  });

  it('shows a readable error when the server refuses', async () => {
    mocked.setActiveLanguage.mockRejectedValueOnce(new Error('language_not_available'));
    await wrap(<LanguagesCard home={home} />);
    await fireEvent.press(await screen.findByRole('radio', { name: 'Español (ES), начать' }));
    expect(await screen.findByText('Этот язык пока недоступен.')).toBeTruthy();
  });
});
