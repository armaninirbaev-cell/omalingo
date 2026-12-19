import type { StartGameResponse } from '@omalingo/domain';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import i18n from '@/i18n';

import { GamePlayer } from './GamePlayer';

jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));
jest.mock('@/ui/Screen', () => {
  const { View } = jest.requireActual('react-native');
  return { Screen: ({ children, footer }: { children: unknown; footer?: unknown }) => <View>{children as never}{footer as never}</View> };
});
jest.mock('@/lib/media', () => ({ playMedia: jest.fn(), stopMedia: jest.fn(), signedMediaUrl: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));

beforeAll(async () => { await i18n.changeLanguage('ru'); });

const puzzle: StartGameResponse = {
  attempt_id: '00000000-0000-4000-8000-0000000000aa', status: 'in_progress',
  game: {
    id: 'GAME-PREA1-09', type: 'sentence_puzzle', skill: 'grammar', timer_required: false, duration_seconds: 90,
    rounds: [
      { index: 0, answered: false, is_correct: null, tokens: [{ id: '0', text: 'name' }, { id: '1', text: 'My' }, { id: '2', text: 'is' }, { id: '3', text: 'Omar.' }] },
      { index: 1, answered: false, is_correct: null, tokens: [{ id: '0', text: 'your' }, { id: '1', text: 'name?' }, { id: '2', text: "What's" }] },
    ],
  },
};

describe('GamePlayer', () => {
  it('Sentence Puzzle: no timer, server feedback per round, practice result without XP', async () => {
    const submit = jest.fn()
      .mockResolvedValueOnce({ is_correct: true, correct_answer: { text: 'My name is Omar.' } })
      .mockResolvedValueOnce({ is_correct: false, correct_answer: { text: "What's your name?" } });
    const complete = jest.fn().mockResolvedValue({ attempt_id: puzzle.attempt_id, correct: 1, total: 2, xp_awarded: 0 });
    await render(<GamePlayer data={puzzle} submit={submit} complete={complete} onAgain={jest.fn()} />);
    expect(screen.getByText('🎮 Sentence Puzzle')).toBeTruthy();
    expect(screen.getByText(/Навык: грамматика/)).toBeTruthy();
    expect(screen.getByText('Без таймера: играйте в своём темпе.')).toBeTruthy();

    for (const w of ['My', 'name', 'is', 'Omar.']) await fireEvent.press(screen.getByRole('button', { name: w }));
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith(0, { order: ['1', '0', '2', '3'] }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Следующий раунд' }));

    for (const w of ['your', 'name?', "What's"]) await fireEvent.press(screen.getByRole('button', { name: w }));
    await fireEvent.press(screen.getByRole('button', { name: 'Проверить' }));
    expect(await screen.findByText("Правильно: What's your name?")).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Завершить игру' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Завершить игру' }));
    expect(await screen.findByText('Верно 1 из 2')).toBeTruthy();
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('a sound game without audio files is shown as unavailable, not faked', async () => {
    const sound: StartGameResponse = { ...puzzle, game: { ...puzzle.game, type: 'sound_hunter', skill: 'listening',
      rounds: [{ index: 0, answered: false, is_correct: null, media: [], options: [{ id: '1', text: 'cat' }] }] } };
    await render(<GamePlayer data={sound} submit={jest.fn()} complete={jest.fn()} onAgain={jest.fn()} />);
    expect(screen.getByText(/появится, когда будут готовы картинки и звуки/)).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'cat' })).toBeNull();
  });

  it('Sound Hunter: "can\'t listen" asks the server for the text of this round', async () => {
    const sound: StartGameResponse = { ...puzzle, game: { ...puzzle.game, type: 'sound_hunter', skill: 'listening',
      rounds: [{ index: 0, answered: false, is_correct: null,
        media: [{ kind: 'audio', path: 'first-steps/v1/a.mp3', synthetic: false }] as never, options: [{ id: '1', text: 'cat' }] }] } };
    const reveal = jest.fn().mockResolvedValue('cat');
    await render(<GamePlayer data={sound} submit={jest.fn()} complete={jest.fn()} reveal={reveal} onAgain={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Не могу слушать — показать текст' }));
    expect(await screen.findByText('Текст: cat')).toBeTruthy();
    expect(reveal).toHaveBeenCalledWith(0);
  });
});
