import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { type AppSettings, fetchMyPrefs, fetchSettings, type FeedFilters, saveMyPrefs, type UserPrefs } from './api';
import { useAuth } from './auth';

interface Store {
  filters: FeedFilters;
  setFilters: (f: FeedFilters) => void;
  /** app-wide settings with this account's own deal levels on top (what the screens use) */
  settings: AppSettings | null;
  /** app-wide only: scanning, AI, market (admin edits them) */
  appSettings: AppSettings | null;
  reloadSettings: () => Promise<void>;
  /** this account's own alert settings and feed defaults */
  prefs: UserPrefs | null;
  savePrefs: (patch: Partial<UserPrefs>) => Promise<void>;
}

export const EMPTY_FILTERS: FeedFilters = { district: null, brands: [], minPrice: null, maxPrice: null, sort: 'newest' };

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [filters, setFilters] = useState<FeedFilters>(EMPTY_FILTERS);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [prefs, setPrefs] = useState<UserPrefs | null>(null);

  const reloadSettings = useCallback(async () => {
    try {
      setSettings(await fetchSettings());
    } catch {
      // offline: screens fall back to default tiers
    }
  }, []);
  useEffect(() => { reloadSettings(); }, [reloadSettings]);

  // Signed in: the account's saved default district and sort become the starting filters.
  useEffect(() => {
    if (!userId) { setPrefs(null); return; }
    fetchMyPrefs().then(p => {
      setPrefs(p);
      setFilters(f => ({ ...f, district: p.feed_defaults?.districts?.[0] ?? null, sort: p.feed_defaults?.sort ?? 'newest' }));
    }).catch(() => {});
  }, [userId]);

  const savePrefs = useCallback(async (patch: Partial<UserPrefs>) => {
    if (!userId) return;
    setPrefs(p => (p ? { ...p, ...patch } : p));
    await saveMyPrefs(userId, patch);
  }, [userId]);

  const merged = useMemo(() => (settings ? { ...settings, ...(prefs?.deal_settings ?? {}) } as AppSettings : null), [settings, prefs]);
  const value = useMemo(() => ({ filters, setFilters, settings: merged, appSettings: settings, reloadSettings, prefs, savePrefs }),
    [filters, merged, settings, reloadSettings, prefs, savePrefs]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside StoreProvider');
  return s;
}

export const DEFAULT_DEAL_TIERS = [{ name: 'Deal', minPct: 10, minRs: 5000 }, { name: 'Great', minPct: 20, minRs: 10000 }, { name: 'AAA', minPct: 30, minRs: 20000 }];
export const DEFAULT_GPU_DEAL_TIERS = [{ name: 'Deal', minPct: 10, minRs: 2000 }, { name: 'Great', minPct: 20, minRs: 4000 }, { name: 'AAA', minPct: 30, minRs: 8000 }];
export const DEFAULT_DAMAGED_TIERS = [{ name: 'Slightly low', minPct: 10 }, { name: 'Low', minPct: 30 }, { name: 'Very low', minPct: 50 }];

/** Tiers sorted from the strictest (highest %) down, as shown in the segmented controls. */
export function tiersDesc<T extends { name: string; minPct: number }>(t: T[]): T[] {
  return [...t].sort((a, b) => b.minPct - a.minPct);
}
