import { render } from '@testing-library/react-native';
import { TextInput } from 'react-native';
import DescriptionField from '../listing/DescriptionField';
import TitleField from '../listing/TitleField';
import PickupPicker from '../listing/PickupPicker';
import { MAX_PHOTOS } from '../listing/useListingForm';

it.each([
  [TitleField, 100],
  [PickupPicker, 100],
  [DescriptionField, 2000],
] as const)('sets the native limit for %p', (Field, length) => {
  const view = render(<Field value="" onChange={jest.fn()} />);
  expect(view.UNSAFE_getByType(TextInput).props.maxLength).toBe(length);
});

it('allows eight photos', () => {
  expect(MAX_PHOTOS).toBe(8);
});
