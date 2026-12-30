import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Animated } from 'react-native';
import GreetingRow from '../GreetingRow';

jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('@expo/vector-icons', () => {
  const { Text } = require('react-native');
  return { Ionicons: ({ name }: { name: string }) => <Text>{name}</Text> };
});

const touch = { persist: () => {}, currentTarget: { measure: () => {} }, nativeEvent: { pageX: 0, pageY: 0, touches: [] } };

it.each([['Saved', 'heart'], ['Notifications', 'notifications']])('fills the %s icon only while it is pressed', (label, icon) => {
  jest.useFakeTimers();
  render(
    <GreetingRow
      progress={new Animated.Value(0)}
      collapsed={false}
      firstName="Maya"
      unreadCount={0}
      onSavedPress={() => {}}
      onBellPress={() => {}}
    />,
  );
  const button = screen.getByLabelText(label);
  expect(screen.queryByText(icon)).toBeNull();

  fireEvent(button, 'responderGrant', touch);
  act(() => { jest.advanceTimersByTime(50); });
  expect(screen.getByText(icon)).toBeTruthy();

  fireEvent(button, 'responderRelease', touch);
  act(() => { jest.advanceTimersByTime(500); });
  expect(screen.queryByText(icon)).toBeNull();
  expect(screen.getByText(`${icon}-outline`)).toBeTruthy();
  jest.useRealTimers();
});
