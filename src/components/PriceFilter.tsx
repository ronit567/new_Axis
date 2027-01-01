import { useRef, useState } from 'react';
import { GestureResponderEvent, StyleSheet, Text, View } from 'react-native';
import { COLORS, FONTS, SIZES } from '../constants/theme';
import { haptics } from '../lib/haptics';

const MIN = 10;
const STEP = 10;
const HANDLE = 28;
// The top of the slider means "no limit", so dearer items are never hidden.
export const PRICE_ANY = 500;

const clamp = (price: number) => Math.min(PRICE_ANY, Math.max(MIN, price));

type Props = { value: number; onChange: (value: number) => void };

export default function PriceFilter({ value, onChange }: Props) {
  const [width, setWidth] = useState(0);
  // Search again when the finger lifts, not at every step along the way.
  const [dragged, setDragged] = useState<number | null>(null);
  const trackStart = useRef(0);

  const shown = dragged ?? value;
  const travel = Math.max(1, width - HANDLE);
  const left = ((shown - MIN) / (PRICE_ANY - MIN)) * travel;
  const label = shown === PRICE_ANY ? 'Any price' : `Up to $${shown}`;

  const priceAt = (pageX: number) => {
    const along = (pageX - trackStart.current - HANDLE / 2) / travel;
    return clamp(Math.round((MIN + along * (PRICE_ANY - MIN)) / STEP) * STEP);
  };
  const drag = ({ nativeEvent }: GestureResponderEvent) => {
    const next = priceAt(nativeEvent.pageX);
    if (next === shown) return;
    if (next === MIN || next === PRICE_ANY) haptics.tap();
    setDragged(next);
  };
  const grab = (event: GestureResponderEvent) => {
    const { pageX, locationX } = event.nativeEvent;
    const fromHandle = locationX - left - HANDLE / 2;
    // Holding the handle off-centre must not nudge it; tapping the line moves it.
    const slip = Math.abs(fromHandle) <= 22 ? fromHandle : 0;
    trackStart.current = pageX - locationX + slip;
    drag(event);
  };

  return (
    <View>
      <View style={styles.header}>
        <Text style={styles.title}>Price</Text>
        <Text style={styles.value} accessible={false}>{label}</Text>
      </View>
      <View
        style={styles.touch}
        onLayout={event => setWidth(event.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={grab}
        onResponderMove={drag}
        onResponderRelease={({ nativeEvent }) => {
          setDragged(null);
          onChange(priceAt(nativeEvent.pageX));
        }}
        onResponderTerminate={() => setDragged(null)}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Maximum price"
        accessibilityValue={{ text: label }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={({ nativeEvent }) =>
          onChange(clamp(value + (nativeEvent.actionName === 'increment' ? STEP : -STEP)))}
      >
        <View style={styles.track} pointerEvents="none">
          <View style={[styles.fill, { width: left + HANDLE / 2 }]} />
        </View>
        <View
          style={[styles.handle, { transform: [{ translateX: left }] }]}
          pointerEvents="none"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline',
  },
  title: { fontSize: SIZES.base, lineHeight: 20, fontFamily: FONTS.semibold, color: COLORS.text },
  value: {
    fontSize: SIZES.md, lineHeight: 20, color: COLORS.text, fontVariant: ['tabular-nums'],
  },
  touch: { height: 48, justifyContent: 'center' },
  track: { height: 4, borderRadius: 2, backgroundColor: COLORS.separator, overflow: 'hidden' },
  fill: { height: 4, backgroundColor: COLORS.primary },
  handle: {
    position: 'absolute', left: 0, width: HANDLE, height: HANDLE, borderRadius: HANDLE / 2,
    backgroundColor: COLORS.white,
    shadowColor: '#000', shadowOpacity: 0.22, shadowRadius: 5, shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
});
