import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { COLORS, FONTS } from '../constants/theme';

export default function AxisWordmark({ inverted = false }: { inverted?: boolean }) {
  return (
    <View style={styles.wordmark} accessible accessibilityLabel="Axis">
      <Image
        source={require('../../assets/axis-price-tag.svg')}
        style={styles.mark}
        tintColor={inverted ? COLORS.white : undefined}
        accessible={false}
      />
      <Text style={[styles.brand, inverted && styles.inverted]} maxFontSizeMultiplier={1.25}>Axis</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wordmark: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  mark: { width: 32, height: 32 },
  inverted: { color: COLORS.white },
  brand: { fontFamily: FONTS.bold, color: COLORS.text, fontSize: 28, letterSpacing: -1 },
});
