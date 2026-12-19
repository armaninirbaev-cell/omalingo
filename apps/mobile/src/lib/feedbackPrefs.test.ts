import AsyncStorage from '@react-native-async-storage/async-storage';

import { DEFAULT_FEEDBACK_PREFS, getFeedbackPrefs, loadFeedbackPrefs, resetFeedbackPrefsForTests, setFeedbackPrefs } from './feedbackPrefs';

beforeEach(async () => { await AsyncStorage.clear(); resetFeedbackPrefsForTests(); });

describe('feedback preferences (D45)', () => {
  it('defaults: animations on, sounds off', async () => {
    await loadFeedbackPrefs();
    expect(getFeedbackPrefs()).toEqual({ animations: true, sounds: false });
    expect(DEFAULT_FEEDBACK_PREFS.sounds).toBe(false);
  });

  it('saves on the device and restores after restart', async () => {
    await setFeedbackPrefs({ sounds: true, animations: false });
    resetFeedbackPrefsForTests();
    await loadFeedbackPrefs();
    expect(getFeedbackPrefs()).toEqual({ animations: false, sounds: true });
  });

  it('ignores a damaged saved value', async () => {
    await AsyncStorage.setItem('omalingo.feedbackPrefs.v1', '{not json');
    await loadFeedbackPrefs();
    expect(getFeedbackPrefs()).toEqual(DEFAULT_FEEDBACK_PREFS);
  });
});
