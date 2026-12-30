import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(n) }));
// Phones have a WebSocket; Node only has one from version 22. The client looks
// for it when it is created, and this test never opens a connection.
global.WebSocket ??= jest.fn() as unknown as typeof WebSocket;
let mockLocked = false;
jest.mock('expo-secure-store', () => {
  const data = new Map<string, string>();
  return {
    setItemAsync: async (key: string, value: string) => data.set(key, value),
    getItemAsync: async (key: string) => data.get(key),
    deleteItemAsync: async (key: string) => {
      if (mockLocked) throw new Error('Keychain unavailable');
      return data.delete(key);
    },
  };
});

it('clears the persisted SDK session without another network request', async () => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:57321';
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'local-test';
  const transport = jest.spyOn(global, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({
    access_token: 'local-test', refresh_token: 'local-test', token_type: 'bearer',
    expires_in: 3600, user: { id: 'test' },
  }), { status: 200 })).mockRejectedValue(new Error('offline'));
  const { supabase, clearDeviceSession } = require('../supabase') as typeof import('../supabase');
  try {
    const { error } = await supabase.auth.signInWithPassword({ email: 'test@example.test', password: 'local' });
    expect(error).toBeNull();
    expect((await supabase.auth.getSession()).data.session?.user.id).toBe('test');
    const event = jest.fn();
    supabase.auth.onAuthStateChange(event);
    mockLocked = true;
    await clearDeviceSession();
    expect(event).toHaveBeenCalledWith('SIGNED_OUT', null);
    expect((await supabase.auth.getSession()).data.session).toBeNull();
    expect(await AsyncStorage.getAllKeys()).toEqual([]);
    expect(transport).toHaveBeenCalledTimes(1);
  } finally {
    mockLocked = false;
    await supabase.auth.dispose();
    transport.mockRestore();
  }
});
