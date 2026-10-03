import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { type AppSettings, fetchSettings, type FeedFilters } from './api';

interface Store {
  filters: FeedFilters;
  setFilters: (f: FeedFilters) => void;
  settings: AppSettings | null;
  reloadSettings: () => Promise<void>;
}

export const EMPTY_FILTERS: FeedFilters = { district: null, brands: [], minPrice: null, maxPrice: null, sort: 'newest' };

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [filters, setFilters] = useState<FeedFilters>(EMPTY_FILTERS);
  const [settings, setSettings] = useState<AppSettings | null>(null);

  const reloadSettings = useCallback(async () => {
    try {
      setSettings(await fetchSettings());
    } catch {
      // offline: screens fall back to default tiers
    }
  }, []);

  // First load: the saved default district and sort become the starting filters.
  useEffect(() => {
    (async () => {
      try {
        const s = await fetchSettings();
        setSettings(s);
        setFilters(f => ({
          ...f,
          district: s.feed_defaults?.districts?.[0] ?? null,
          sort: s.feed_defaults?.sort ?? 'newest',
        }));
      } catch {
        // keep defaults
      }
    })();
  }, []);

  const value = useMemo(() => ({ filters, setFilters, settings, reloadSettings }), [filters, settings, reloadSettings]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside StoreProvider');
  return s;
}

export const DEFAULT_DEAL_TIERS = [{ name: 'Deal', minPct: 10, minRs: 5000 }, { name: 'Great', minPct: 20, minRs: 10000 }, { name: 'AAA', minPct: 30, minRs: 20000 }];
export const DEFAULT_DAMAGED_TIERS = [{ name: 'Slightly low', minPct: 10 }, { name: 'Low', minPct: 30 }, { name: 'Very low', minPct: 50 }];

/** Tiers sorted from the strictest (highest %) down, as shown in the segmented controls. */
export function tiersDesc<T extends { name: string; minPct: number }>(t: T[]): T[] {
  return [...t].sort((a, b) => b.minPct - a.minPct);
}
