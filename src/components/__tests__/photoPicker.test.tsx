import { fireEvent, render, screen } from '@testing-library/react-native';
import PhotoPicker from '../listing/PhotoPicker';

jest.mock('@expo/vector-icons', () => {
  const { Text } = require('react-native');
  return { Ionicons: ({ name }: { name: string }) => <Text>{name}</Text> };
});

const props = { photos: [], onAdd: jest.fn(), onRemove: jest.fn(), maxPhotos: 8 };

it('opens the photo chooser from the empty cover target', () => {
  render(<PhotoPicker {...props} />);
  expect(screen.getByText('Your first photo becomes the cover.')).toBeOnTheScreen();
  fireEvent.press(screen.getByRole('button', { name: 'Add photo' }));
  expect(props.onAdd).toHaveBeenCalledTimes(1);
});

it('disables photo controls while posting', () => {
  render(<PhotoPicker {...props} editable={false} photos={[{ uri: 'desktop.jpg', mimeType: null, isLocal: true }]} />);
  expect(screen.getByLabelText('Add photo')).toBeDisabled();
  expect(screen.getByLabelText('Photo 1 of 1, cover')).toBeDisabled();
});
