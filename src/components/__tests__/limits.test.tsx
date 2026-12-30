import { render, fireEvent } from '@testing-library/react-native';
import { TextInput } from 'react-native';
import DescriptionField from '../listing/DescriptionField';
import TitleField from '../listing/TitleField';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import DetailPicker from '../listing/DetailPicker';
import { MAX_PHOTOS } from '../listing/useListingForm';

it.each([
  [TitleField, 100],
  [DescriptionField, 2000],
] as const)('sets the native limit for %p', (Field, length) => {
  const view = render(<Field value="" onChange={jest.fn()} />);
  expect(view.UNSAFE_getByType(TextInput).props.maxLength).toBe(length);
});

it('allows eight photos', () => {
  expect(MAX_PHOTOS).toBe(8);
});

it('sets the native limit for custom pickup spots', () => {
  const view = render(
    <SafeAreaProvider initialMetrics={{
      frame: { x: 0, y: 0, width: 375, height: 812 },
      insets: { top: 44, bottom: 34, left: 0, right: 0 },
    }}>
      <DetailPicker label="Pickup" value="" onChange={jest.fn()} />
    </SafeAreaProvider>,
  );
  fireEvent.press(view.getByLabelText('Pickup, Choose'));
  expect(view.UNSAFE_getByType(TextInput).props.maxLength).toBe(100);
});
