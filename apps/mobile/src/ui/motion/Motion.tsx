import { type ReactNode, useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';

import { useFeedbackPrefs } from '@/lib/feedbackPrefs';

import { durationFor, pieces, RETRY_RING, type VisualId } from './animationSpec';

/**
 * True when motion must be skipped: the system "Reduce motion" setting is on, or the learner turned
 * animations off in Settings. Starts as true (fail closed) until the system answer is known.
 */
export function useReducedMotion(): boolean {
  const { animations } = useFeedbackPrefs();
  const [system, setSystem] = useState(true);
  useEffect(() => {
    let active = true;
    let eventReceived = false;
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      eventReceived = true;
      if (active) setSystem(value);
    });
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => { if (active && !eventReceived) setSystem(value); })
      .catch(() => { /* keep the safe default */ });
    return () => { active = false; sub?.remove(); };
  }, []);
  return system || !animations;
}

interface MotionProps {
  id: VisualId;
  /** Changes only on a real UI event (new answer, new result), not on every render. */
  eventKey: string | number;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * One short, non-blocking effect from the package (no shaking on mistakes, no loops). Content is
 * fully visible and usable at every moment of the animation and when motion is reduced.
 */
export function Motion({ id, eventKey, children, style }: MotionProps) {
  const reduced = useReducedMotion();
  const [phase] = useState(() => new Animated.Value(1));
  useEffect(() => {
    phase.stopAnimation();
    if (reduced) { phase.setValue(1); return; }
    phase.setValue(0);
    const animation = Animated.timing(phase, {
      toValue: 1, duration: durationFor(id, false), easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [id, eventKey, reduced, phase]);

  const appears = id === 'ANIM-ENTER' || id === 'ANIM-UNLOCK' || id === 'ANIM-ACHIEVEMENT';
  const opacity = phase.interpolate({ inputRange: [0, 0.35, 1], outputRange: appears ? [0, 1, 1] : [1, 1, 1] });
  const scale = phase.interpolate({
    inputRange: [0, 0.45, 1],
    outputRange: id === 'ANIM-RETRY' ? [1, 1, 1] : id === 'ANIM-ENTER' ? [0.98, 1, 1] : [0.9, 1.06, 1],
  });
  const translateY = phase.interpolate({ inputRange: [0, 1], outputRange: id === 'ANIM-ENTER' || id === 'ANIM-UNLOCK' ? [12, 0] : [0, 0] });

  return (
    <Animated.View style={[style, { opacity, transform: [{ translateY }, { scale }] }]} testID={`motion-${id}`}>
      {children}
      {id === 'ANIM-RETRY' && !reduced ? (
        <Animated.View
          pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants"
          style={[StyleSheet.absoluteFill, {
            borderWidth: RETRY_RING.width, borderRadius: RETRY_RING.radius, borderColor: RETRY_RING.color,
            opacity: phase.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 0.85, 0] }),
          }]}
        />
      ) : null}
      {id === 'ANIM-COMPLETE' && !reduced ? (
        <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill} testID="confetti">
          {pieces.map((p, i) => (
            <Animated.View
              key={i}
              style={{
                position: 'absolute', left: '50%', top: '50%', width: 7, height: 9, borderRadius: 2, backgroundColor: p.color,
                opacity: phase.interpolate({ inputRange: [0, 0.15, 0.65, 1], outputRange: [0, 1, 1, 0] }),
                transform: [
                  { translateX: phase.interpolate({ inputRange: [0, 1], outputRange: [0, p.x] }) },
                  { translateY: phase.interpolate({ inputRange: [0, 1], outputRange: [0, p.y] }) },
                  { rotate: `${p.angle}deg` },
                ],
              }}
            />
          ))}
        </View>
      ) : null}
    </Animated.View>
  );
}
