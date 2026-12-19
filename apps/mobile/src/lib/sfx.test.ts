import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAudioPlayer } from 'expo-audio';

import { resetFeedbackPrefsForTests, setFeedbackPrefs } from './feedbackPrefs';
import { playSfx, releaseSfx } from './sfx';

const created = createAudioPlayer as jest.Mock;

beforeEach(async () => { await AsyncStorage.clear(); resetFeedbackPrefsForTests(); releaseSfx(); created.mockClear(); });

describe('interface sounds (D45)', () => {
  it('stay silent while sounds are off (default)', () => {
    playSfx('SFX-CORRECT');
    expect(created).not.toHaveBeenCalled();
  });

  it('play once per event when the learner turned sounds on, reusing the player', async () => {
    await setFeedbackPrefs({ sounds: true });
    playSfx('SFX-CORRECT');
    playSfx('SFX-CORRECT');
    expect(created).toHaveBeenCalledTimes(1);
    const player = created.mock.results[0]!.value as { play: jest.Mock; seekTo: jest.Mock };
    expect(player.play).toHaveBeenCalledTimes(2);
    expect(player.seekTo).toHaveBeenCalledWith(0);
  });

  it('never throws when the audio module fails', async () => {
    await setFeedbackPrefs({ sounds: true });
    created.mockImplementationOnce(() => { throw new Error('no audio'); });
    expect(() => playSfx('SFX-RETRY')).not.toThrow();
  });
});
