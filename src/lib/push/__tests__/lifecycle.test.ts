// The registration lifecycle with every dependency faked: no native modules,
// no Supabase, no SecureStore. What is under test is the ordering — which
// account a registration is saved for, what gets revoked, and what survives
// a failure.

jest.mock('../../../lib/supabase', () => ({ supabase: {} }));

import { createPushLifecycle, type PushLifecycleDeps } from '../lifecycle';
import type { InstallationCredentials, RevokeIntent } from '../credentials';
import type { PushPermission } from '../native';
import type { PushRegistration, RegisterInstallationInput } from '../../../repositories/PushRepository';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TOKEN = 'ExponentPushToken[device-1]';
const ROTATED = 'ExponentPushToken[device-1-rotated]';

// Enough microtask turns for a chain of awaits to settle; no timers involved,
// so it also works under fake timers.
async function ticks(n = 50) {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(overrides: { permission?: PushPermission; supported?: boolean } = {}) {
  let installation: InstallationCredentials | null = null;
  let revocations: RevokeIntent[] = [];
  let permission: PushPermission = overrides.permission ?? { status: 'granted', canAskAgain: true };
  let token = TOKEN;
  let nextId = 1;
  let clock = 1_000;

  const register = jest.fn(
    async (input: RegisterInstallationInput): Promise<PushRegistration> => {
      if (input.installationId && input.capability && installation?.token === input.token) {
        return { installationId: input.installationId, generation: 1, capability: input.capability };
      }
      const n = nextId++;
      return { installationId: `inst-${n}`, generation: n, capability: `cap-${n}` };
    },
  );
  const revoke = jest.fn(async (_input: PushRegistration) => true);
  const confirm = jest.fn(async (_input: PushRegistration) => true);
  const getPermission = jest.fn(async () => permission);
  const requestPermission = jest.fn();

  const deps: PushLifecycleDeps = {
    native: {
      platform: () => 'ios',
      isSupported: () => overrides.supported ?? true,
      getPermission,
      getExpoPushToken: async () => token,
    },
    repo: { register, revoke, confirm },
    store: {
      loadInstallation: async () => installation,
      saveInstallation: async (c) => {
        installation = c;
      },
      clearInstallation: async () => {
        installation = null;
      },
      loadRevocations: async () => revocations.map((r) => ({ ...r })),
      saveRevocations: async (list) => {
        revocations = list;
      },
    },
    now: () => clock,
  };

  return {
    lifecycle: createPushLifecycle(deps),
    register,
    revoke,
    confirm,
    deps,
    advance: (ms: number) => { clock += ms; },
    getPermission,
    requestPermission,
    installation: () => installation,
    revocations: () => revocations,
    setPermission: (p: PushPermission) => {
      permission = p;
    },
    setToken: (t: string) => {
      token = t;
    },
  };
}

describe('push lifecycle', () => {
  it('does nothing while the session is unknown (auth or profile still loading)', async () => {
    const t = setup();
    expect(await t.lifecycle.sync()).toBe('unknown');
    expect(t.register).not.toHaveBeenCalled();
    expect(t.getPermission).not.toHaveBeenCalled();
  });

  it('registers a signed-in account when the OS already allows notifications, without prompting', async () => {
    const t = setup();
    t.lifecycle.setSession(A);
    expect(await t.lifecycle.sync()).toBe('registered');
    expect(t.register).toHaveBeenCalledWith({
      token: TOKEN,
      platform: 'ios',
      installationId: undefined,
      capability: undefined,
    });
    expect(t.installation()).toMatchObject({ userId: A, installationId: 'inst-1', capability: 'cap-1' });
    // The lifecycle has no way to prompt: only the read-only permission check.
    expect(t.getPermission).toHaveBeenCalled();
    expect(t.requestPermission).not.toHaveBeenCalled();
  });

  it('refreshes with the stored capability, keeping the generation', async () => {
    const t = setup();
    t.lifecycle.setSession(A);
    await t.lifecycle.sync();
    await t.lifecycle.sync();
    expect(t.register).toHaveBeenLastCalledWith({
      token: TOKEN,
      platform: 'ios',
      installationId: 'inst-1',
      capability: 'cap-1',
    });
    expect(t.revoke).not.toHaveBeenCalled();
  });

  it('never registers when permission is denied or undetermined', async () => {
    for (const permission of [
      { status: 'denied', canAskAgain: false },
      { status: 'undetermined', canAskAgain: true },
    ] as PushPermission[]) {
      const t = setup({ permission });
      t.lifecycle.setSession(A);
      expect(await t.lifecycle.sync()).toBe('not-permitted');
      expect(t.register).not.toHaveBeenCalled();
    }
  });

  it('detaches the device when permission is turned off in system Settings', async () => {
    const t = setup();
    t.lifecycle.setSession(A);
    await t.lifecycle.sync();
    t.setPermission({ status: 'denied', canAskAgain: false });
    expect(await t.lifecycle.sync()).toBe('not-permitted');
    expect(t.revoke).toHaveBeenCalledWith({ installationId: 'inst-1', generation: 1, capability: 'cap-1' });
    expect(t.installation()).toBeNull();
    expect(t.revocations()).toEqual([]);
  });

  it('does nothing on a device that cannot receive pushes', async () => {
    const t = setup({ supported: false });
    t.lifecycle.setSession(A);
    expect(await t.lifecycle.sync()).toBe('unsupported');
    expect(t.register).not.toHaveBeenCalled();
  });

  it('on an account change, revokes the previous account before registering the new one', async () => {
    const t = setup();
    t.lifecycle.setSession(A);
    await t.lifecycle.sync();

    // A's session ended without our signOut (e.g. refresh token revoked).
    t.lifecycle.setSession(B);
    expect(await t.lifecycle.sync()).toBe('registered');

    expect(t.revoke).toHaveBeenCalledWith({ installationId: 'inst-1', generation: 1, capability: 'cap-1' });
    expect(t.revoke.mock.invocationCallOrder[0]).toBeLessThan(
      t.register.mock.invocationCallOrder[1],
    );
    // B registered fresh: A's capability was not offered for B.
    expect(t.register).toHaveBeenLastCalledWith(
      expect.objectContaining({ installationId: undefined, capability: undefined }),
    );
    expect(t.installation()).toMatchObject({ userId: B });
  });

  it('a signed-out (or guest) session retires stored credentials and never registers', async () => {
    const t = setup();
    t.lifecycle.setSession(A);
    await t.lifecycle.sync();
    t.lifecycle.setSession(null);
    expect(await t.lifecycle.sync()).toBe('signed-out');
    expect(t.revoke).toHaveBeenCalledTimes(1);
    expect(t.installation()).toBeNull();
    expect(t.register).toHaveBeenCalledTimes(1);
  });

  it('sign-out during an in-flight registration: the late result is revoked, never saved', async () => {
    const t = setup();
    const pending = deferred<PushRegistration>();
    t.register.mockImplementationOnce(() => pending.promise);

    t.lifecycle.setSession(A);
    const sync = t.lifecycle.sync();
    // Let the sync reach the register call.
    await ticks();
    expect(t.register).toHaveBeenCalledTimes(1);

    // Sign-out while the RPC is in flight; it cannot wait for the network.
    const detach = t.lifecycle.detachForSignOut(50);
    pending.resolve({ installationId: 'late', generation: 7, capability: 'late-cap' });

    expect(await sync).toBe('superseded');
    await detach;
    expect(t.installation()).toBeNull();
    expect(t.revoke).toHaveBeenCalledWith({ installationId: 'late', generation: 7, capability: 'late-cap' });
  });

  it('sign-out is bounded even when the chain is stuck on a hung request', async () => {
    jest.useFakeTimers();
    try {
      const t = setup();
      t.register.mockImplementationOnce(() => new Promise(() => {}));
      t.lifecycle.setSession(A);
      void t.lifecycle.sync();
      await ticks();

      let done = false;
      const detach = t.lifecycle.detachForSignOut(2500).then(() => {
        done = true;
      });
      jest.advanceTimersByTime(2500);
      await detach;
      expect(done).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('an offline sign-out keeps a durable revoke intent that a later signed-out flush completes', async () => {
    const t = setup();
    t.lifecycle.setSession(A);
    await t.lifecycle.sync();

    t.revoke.mockRejectedValueOnce(new Error('network request failed'));
    await t.lifecycle.detachForSignOut(1000);

    expect(t.installation()).toBeNull();
    expect(t.revocations()).toEqual([
      { installationId: 'inst-1', generation: 1, capability: 'cap-1', createdAt: 1_000, attempts: 1, nextAttemptAt: 2_000 },
    ]);

    // Back online, still signed out (the revoke RPC is granted to anon).
    t.advance(1000);
    await t.lifecycle.flushRevocations();
    expect(t.revoke).toHaveBeenCalledTimes(2);
    expect(t.revocations()).toEqual([]);
    // Nothing was registered for anyone in the meantime.
    expect(t.register).toHaveBeenCalledTimes(1);
  });

  it('after sign-out, nothing registers until a new session is set', async () => {
    const t = setup();
    t.lifecycle.setSession(A);
    await t.lifecycle.sync();
    await t.lifecycle.detachForSignOut(1000);
    expect(await t.lifecycle.sync()).toBe('signed-out');
    expect(t.register).toHaveBeenCalledTimes(1);
  });

  it('a rotated token registers the new token and revokes the old installation', async () => {
    const t = setup();
    t.lifecycle.setSession(A);
    await t.lifecycle.sync();
    t.setToken(ROTATED);
    expect(await t.lifecycle.sync()).toBe('registered');

    expect(t.register).toHaveBeenLastCalledWith(
      expect.objectContaining({ token: ROTATED, installationId: 'inst-1', capability: 'cap-1' }),
    );
    expect(t.revoke).toHaveBeenCalledWith({ installationId: 'inst-1', generation: 1, capability: 'cap-1' });
    expect(t.installation()).toMatchObject({ token: ROTATED, installationId: 'inst-2' });
  });

  it('a failed registration reports failed and leaves no credentials behind', async () => {
    const t = setup();
    t.register.mockRejectedValueOnce(new Error('offline'));
    t.lifecycle.setSession(A);
    expect(await t.lifecycle.sync()).toBe('failed');
    expect(t.installation()).toBeNull();
  });
  it('keeps retrying an unresolved revocation after 25 failures and 30 days', async () => {
    const t = setup();
    t.lifecycle.setSession(A);
    await t.lifecycle.sync();
    t.revoke.mockRejectedValue(new Error('offline'));
    await t.lifecycle.detachForSignOut();
    for (let i = 0; i < 30; i += 1) {
      t.advance(31 * 24 * 60 * 60 * 1000);
      await t.lifecycle.flushRevocations();
    }
    expect(t.revocations()).toHaveLength(1);
    expect(t.revocations()[0].attempts).toBe(31);
    t.revoke.mockResolvedValue(true);
    t.advance(60 * 60 * 1000);
    await t.lifecycle.flushRevocations();
    expect(t.revocations()).toEqual([]);
  });

  it('never confirms when credentials cannot be saved, and tries to revoke', async () => {
    const t = setup();
    t.deps.store.saveInstallation = async () => { throw new Error('keychain unavailable'); };
    t.lifecycle.setSession(A);
    expect(await t.lifecycle.sync()).toBe('failed');
    expect(t.confirm).not.toHaveBeenCalled();
    expect(t.revoke).toHaveBeenCalledWith({ installationId: 'inst-1', generation: 1, capability: 'cap-1' });
  });

  it('treats a rejected confirmation as a failure, retaining the saved proof', async () => {
    const t = setup();
    t.confirm.mockResolvedValueOnce(false);
    t.lifecycle.setSession(A);
    expect(await t.lifecycle.sync()).toBe('failed');
    expect(t.installation()?.capability).toBe('cap-1');
    expect(await t.lifecycle.sync()).toBe('registered');
  });

  it('revokes a registration when sign-out happens during confirmation', async () => {
    const t = setup();
    const pending = deferred<boolean>();
    t.confirm.mockImplementationOnce(() => pending.promise);
    t.lifecycle.setSession(A);
    const sync = t.lifecycle.sync();
    await ticks();
    const detach = t.lifecycle.detachForSignOut();
    pending.resolve(true);
    expect(await sync).toBe('superseded');
    await detach;
    expect(t.installation()).toBeNull();
    expect(t.revoke).toHaveBeenCalledWith({ installationId: 'inst-1', generation: 1, capability: 'cap-1' });
  });

  it('retains volatile proof if both local persistence and immediate revocation fail', async () => {
    const t = setup();
    t.deps.store.saveInstallation = async () => { throw new Error('keychain unavailable'); };
    const saveIntents = t.deps.store.saveRevocations;
    t.deps.store.saveRevocations = async () => { throw new Error('keychain unavailable'); };
    t.revoke.mockRejectedValue(new Error('offline'));
    t.lifecycle.setSession(A);
    expect(await t.lifecycle.sync()).toBe('failed');
    expect(t.confirm).not.toHaveBeenCalled();
    t.deps.store.saveRevocations = saveIntents;
    t.revoke.mockResolvedValue(true);
    await t.lifecycle.detachForSignOut();
    expect(t.revoke).toHaveBeenCalledTimes(2);
    expect(t.revocations()).toEqual([]);
  });

  it('revokes instead of confirming when sign-out occurs during the credential write', async () => {
    const t = setup();
    const pending = deferred<void>();
    const save = t.deps.store.saveInstallation;
    t.deps.store.saveInstallation = async (creds) => { await pending.promise; await save(creds); };
    t.lifecycle.setSession(A);
    const sync = t.lifecycle.sync();
    await ticks();
    const detach = t.lifecycle.detachForSignOut();
    pending.resolve();
    expect(await sync).toBe('superseded');
    await detach;
    expect(t.confirm).not.toHaveBeenCalled();
    expect(t.installation()).toBeNull();
    expect(t.revoke).toHaveBeenCalledWith({ installationId: 'inst-1', generation: 1, capability: 'cap-1' });
  });

});
