import { act, fireEvent, render, screen } from '@testing-library/react-native';
import PhotoPicker from '../listing/PhotoPicker';

jest.mock('@expo/vector-icons', () => {
  const { Text } = require('react-native');
  return { Ionicons: ({ name }: { name: string }) => <Text>{name}</Text> };
});

const props = { photos: [], onAdd: jest.fn(), onRemove: jest.fn(), maxPhotos: 8 };

it('fills the camera only while pressed', () => {
  jest.useFakeTimers();
  try {
    render(<PhotoPicker {...props} />);
    const button = screen.getByLabelText('Add photo');
    const touch = { persist: () => {}, currentTarget: { measure: () => {} }, nativeEvent: { pageX: 0, pageY: 0, touches: [] } };
    expect(screen.getByText('camera-outline')).toBeOnTheScreen();
    fireEvent(button, 'responderGrant', touch);
    act(() => { jest.advanceTimersByTime(50); });
    expect(screen.getByText('camera')).toBeOnTheScreen();
    fireEvent(button, 'responderRelease', touch);
    act(() => { jest.advanceTimersByTime(500); });
    expect(screen.getByText('camera-outline')).toBeOnTheScreen();
  } finally {
    jest.useRealTimers();
  }
});

it('disables photo controls while posting', () => {
  render(<PhotoPicker {...props} editable={false} photos={[{ uri: 'desktop.jpg', mimeType: null, isLocal: true }]} />);
  expect(screen.getByLabelText('Add photo')).toBeDisabled();
  expect(screen.getByLabelText('Photo 1 of 1, cover')).toBeDisabled();
});
