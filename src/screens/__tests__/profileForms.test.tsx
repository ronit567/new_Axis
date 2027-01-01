import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { ScrollView } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import EditProfileScreen from '../EditProfileScreen';
import SetupProfileScreen from '../SetupProfileScreen';

const mockSave = jest.fn();
const goBack = jest.fn();
const navigation = { goBack } as never;
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: { user_metadata: { full_name: 'Sam' } } }),
}));
jest.mock('../../hooks/useProfile', () => ({
  useCurrentProfile: () => ({ data: {
    name: 'Sam', year: 2, program: 'Ivey HBA', bio: '', location: 'UCC', avatarUrl: null,
  } }),
  useUpsertProfile: () => ({ mutateAsync: mockSave }),
}));

beforeEach(() => jest.clearAllMocks());

it.each([true, false])('chooses a program and saves profile fields (setup %s)', async setup => {
  render(
    <SafeAreaProvider initialMetrics={{
      frame: { x: 0, y: 0, width: 375, height: 812 }, insets: { top: 44, bottom: 34, left: 0, right: 0 },
    }}>
      {setup
        ? <SetupProfileScreen navigation={navigation} route={{} as never} />
        : <EditProfileScreen navigation={navigation} route={{} as never} />}
    </SafeAreaProvider>,
  );
  const save = screen.getByLabelText(setup ? 'Finish & explore' : 'Save changes');
  if (!setup) {
    expect(screen.queryByLabelText('Save profile')).toBeNull();
    expect(within(screen.UNSAFE_getByType(ScrollView)).queryByText('Save changes')).toBeNull();
    fireEvent.changeText(screen.getByDisplayValue('UCC'), ' Library ');
  }
  const name = screen.getByDisplayValue('Sam');
  fireEvent.changeText(name, '  ');
  expect(save).toBeDisabled();
  fireEvent.changeText(name, ' Sam Lee ');
  fireEvent.press(screen.getByLabelText('Program, Ivey HBA'));
  expect(screen.getByLabelText('Close Program')).toBeOnTheScreen();
  fireEvent.press(screen.getByText('Science'));
  // The sheet closes on a real animation, which can take over a second on a busy CI runner.
  await waitFor(() => expect(screen.queryByLabelText('Close Program')).toBeNull(), { timeout: 10000 });
  expect(screen.getByLabelText('Program, Science')).toBeOnTheScreen();
  fireEvent.press(screen.getByText('Grad'));
  fireEvent.changeText(screen.getByPlaceholderText(setup ? /2nd-year/ : /Tell buyers/), ' Hello ');
  await act(async () => { fireEvent.press(save); });
  expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({
    name: 'Sam Lee', program: 'Science', year: null, bio: 'Hello', photo: null,
    ...(!setup && { location: 'Library', removePhoto: false }),
  }));
  expect(goBack).toHaveBeenCalledTimes(setup ? 0 : 1);
});
