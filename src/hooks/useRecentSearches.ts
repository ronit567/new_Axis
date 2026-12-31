import { useCallback, useEffect, useState } from 'react';
import storage from '@react-native-async-storage/async-storage';
import { useAuth } from '../context/AuthContext';

const LIMIT = 6;
const EMPTY: string[] = [];
// Serialize reads and writes even when the Search tab is recreated.
let tail = Promise.resolve();
function enqueue(operation: () => Promise<void>) {
  tail = tail.then(operation).catch(() => undefined);
}

async function read(key: string): Promise<string[]> {
  const raw = await storage.getItem(key);
  const parsed: unknown = raw ? JSON.parse(raw) : [];
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string').slice(0, LIMIT) : [];
}

export function useRecentSearches() {
  const { user } = useAuth();
  const key = 'recent-searches:' + (user?.id ?? 'guest');
  const [snapshot, setSnapshot] = useState<{ key: string; entries: string[] }>();

  useEffect(() => {
    let active = true;
    enqueue(async () => {
      const entries = await read(key);
      if (active) setSnapshot({ key, entries });
    });
    return () => { active = false; };
  }, [key]);

  const remember = useCallback((text: string) => {
    const query = text.trim();
    if (!query) return;
    enqueue(async () => {
      const previous = await read(key).catch(() => EMPTY);
      const entries = [query, ...previous.filter(entry => entry.toLowerCase() !== query.toLowerCase())].slice(0, LIMIT);
      await storage.setItem(key, JSON.stringify(entries));
      setSnapshot(current => current?.key === key || !current ? { key, entries } : current);
    });
  }, [key]);

  function clear() {
    enqueue(async () => {
      await storage.removeItem(key);
      setSnapshot(current => current?.key === key ? { key, entries: EMPTY } : current);
    });
  }

  return { entries: snapshot?.key === key ? snapshot.entries : EMPTY, remember, clear };
}
