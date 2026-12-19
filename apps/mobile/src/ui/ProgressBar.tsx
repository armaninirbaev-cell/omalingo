import { colors, radius } from '@omalingo/design-tokens';
import { useEffect, useState } from 'react';
import { Animated, Easing, View } from 'react-native';

import { useReducedMotion } from './motion/Motion';
import { clampProgress, durationFor } from './motion/animationSpec';

/** Progress bar; the fill moves smoothly (ANIM-PROGRESS, 320 ms) unless motion is reduced (D45). */
export function ProgressBar({ value, max, color = colors.accent, label }: { value: number; max: number; color?: string; label: string }) {
  const pct = max > 0 ? clampProgress(value / max) : 0;
  const reduced = useReducedMotion();
  const [fill] = useState(() => new Animated.Value(pct));
  useEffect(() => {
    fill.stopAnimation();
    if (reduced) { fill.setValue(pct); return; }
    const a = Animated.timing(fill, {
      toValue: pct, duration: durationFor('ANIM-PROGRESS', false), easing: Easing.out(Easing.cubic), useNativeDriver: false, isInteraction: false,
    });
    a.start();
    return () => a.stop();
  }, [fill, pct, reduced]);
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max, now: Math.min(value, max) }}
      style={{ height: 10, borderRadius: radius.pill, backgroundColor: colors.surfaceHigh, overflow: 'hidden' }}>
      <Animated.View
        testID="progress-fill"
        style={{
          width: fill.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }),
          height: '100%', backgroundColor: color, borderRadius: radius.pill,
        }}
      />
    </View>
  );
}
