import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Text } from 'react-native';

import { resetFeedbackPrefsForTests, setFeedbackPrefs } from '@/lib/feedbackPrefs';

import { Motion } from './Motion';
import { pieces, specs } from './animationSpec';

let systemReduce = false;
beforeEach(async () => {
  await AsyncStorage.clear();
  resetFeedbackPrefsForTests();
  systemReduce = false;
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(() => Promise.resolve(systemReduce));
});
afterEach(() => jest.restoreAllMocks());

const flush = () => act(async () => { await Promise.resolve(); });

describe('Motion (Animation Kit, D45)', () => {
  it('package rules: 8 effects, short and non-looping, confetti capped at 10', () => {
    expect(Object.keys(specs)).toHaveLength(8);
    for (const s of Object.values(specs)) expect(s.duration).toBeLessThanOrEqual(480);
    expect(pieces).toHaveLength(10);
  });

  it('shows confetti on lesson completion when motion is allowed; content stays readable', async () => {
    await render(<Motion id="ANIM-COMPLETE" eventKey="l1"><Text>Урок пройден!</Text></Motion>);
    await flush();
    expect(screen.getByText('Урок пройден!')).toBeTruthy();
    expect(screen.getByTestId('confetti', { includeHiddenElements: true })).toBeTruthy();
  });

  it('no confetti when the system asks to reduce motion', async () => {
    systemReduce = true;
    await render(<Motion id="ANIM-COMPLETE" eventKey="l1"><Text>Урок пройден!</Text></Motion>);
    await flush();
    expect(screen.queryByTestId('confetti', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByText('Урок пройден!')).toBeTruthy();
  });

  it('no effects when the learner turned animations off in Settings', async () => {
    await setFeedbackPrefs({ animations: false });
    await render(<Motion id="ANIM-RETRY" eventKey="e1"><Text>Неверно</Text></Motion>);
    await flush();
    expect(screen.getByText('Неверно')).toBeTruthy();
    expect(screen.getByTestId('motion-ANIM-RETRY')).toBeTruthy();
    // Retry highlight ring (the only extra layer of this effect) is not drawn.
    expect(screen.getByTestId('motion-ANIM-RETRY', { includeHiddenElements: true }).children).toHaveLength(1);
  });
});
