const mockStore = new Map<string, string>();
let mockFailAt = '';
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    if (key.includes(mockFailAt) && mockFailAt) throw new Error('keychain failure');
    mockStore.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => { mockStore.delete(key); }),
}));
import { secureCredentialStore, type RevokeIntent } from '../credentials';

const entry = (i: number): RevokeIntent => ({ installationId: `id-${i}`, generation: i, capability: `secret-${i}`, createdAt: 1, attempts: 0 });
beforeEach(() => { mockStore.clear(); mockFailAt = ''; });

describe('secure revocation storage', () => {
  it('persists and reloads more than six entries in bounded chunks', async () => {
    const intents = Array.from({ length: 19 }, (_, i) => entry(i));
    await secureCredentialStore.saveRevocations(intents);
    expect(await secureCredentialStore.loadRevocations()).toEqual(intents);
    const chunks = [...mockStore.values()].filter((v) => v.startsWith('['));
    expect(chunks).toHaveLength(4);
    expect(chunks.every((chunk) => JSON.parse(chunk).length <= 6)).toBe(true);
  });

  it('preserves the published list when a later chunk write fails', async () => {
    const initial = [entry(1)];
    await secureCredentialStore.saveRevocations(initial);
    mockFailAt = '.1';
    await expect(secureCredentialStore.saveRevocations(Array.from({ length: 8 }, (_, i) => entry(i)))).rejects.toThrow();
    expect(await secureCredentialStore.loadRevocations()).toEqual(initial);
  });

  it('reads the legacy array and upgrades it on the next save', async () => {
    mockStore.set('axis.push.revocations.v1', JSON.stringify([entry(1)]));
    expect(await secureCredentialStore.loadRevocations()).toEqual([entry(1)]);
    await secureCredentialStore.saveRevocations([entry(1), entry(2)]);
    expect(await secureCredentialStore.loadRevocations()).toEqual([entry(1), entry(2)]);
  });
});
