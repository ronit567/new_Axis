import { View, StyleSheet } from 'react-native';
import HeaderIconButton from './layout/HeaderIconButton';
import { COLORS } from '../constants/theme';

type Props = {
  currentStep: number;
  totalSteps?: number;
  // Omit on a screen with nothing to go back to (e.g. a mandatory gate) — the
  // back button is then replaced by a spacer so the step dots stay centered.
  onBack?: () => void;
};

export default function StepHeader({ currentStep, totalSteps = 3, onBack }: Props) {
  return (
    <View style={styles.container}>
      {onBack ? (
        <HeaderIconButton icon="chevron-back" plain size={22} color={COLORS.text}
          onPress={onBack} accessibilityLabel="Back" />
      ) : (
        <View style={styles.placeholder} />
      )}
      <View style={styles.stepsRow}>
        {Array.from({ length: totalSteps }).map((_, i) => (
          <View
            key={i}
            style={[
              styles.step,
              i < currentStep ? styles.stepActive : styles.stepInactive,
              i < totalSteps - 1 ? styles.stepMargin : null,
            ]}
          />
        ))}
      </View>
      <View style={styles.placeholder} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    marginHorizontal: -10,
  },
  stepsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  step: {
    height: 4,
    width: 32,
    borderRadius: 2,
  },
  stepActive: {
    backgroundColor: COLORS.stepActive,
  },
  stepInactive: {
    backgroundColor: COLORS.stepInactive,
  },
  stepMargin: {
    marginRight: 6,
  },
  placeholder: {
    width: 44, height: 44,
  },
});
