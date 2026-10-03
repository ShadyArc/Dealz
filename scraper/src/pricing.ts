// Clean-median pricing and deal / damaged tiering.

export interface Stats { n: number; median: number; p25: number; p75: number; trimmedMean: number }

export const MIN_SAMPLE = 5;

export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Stats over clean asking prices. Drops wild outliers first (outside 3x IQR fences),
 * so a few placeholder-ish prices that slipped through don't move the median.
 */
export function computeStats(prices: number[], minSample = MIN_SAMPLE): Stats | null {
  const s = prices.filter(p => Number.isFinite(p) && p > 0).sort((a, b) => a - b);
  if (s.length < minSample) return null;
  const q1 = quantile(s, 0.25);
  const q3 = quantile(s, 0.75);
  const iqr = q3 - q1;
  const kept = s.filter(p => p >= q1 - 3 * iqr && p <= q3 + 3 * iqr);
  if (kept.length < minSample) return null;
  const cut = Math.floor(kept.length * 0.1);
  const trimmed = kept.slice(cut, kept.length - cut);
  return {
    n: kept.length,
    median: Math.round(quantile(kept, 0.5)),
    p25: Math.round(quantile(kept, 0.25)),
    p75: Math.round(quantile(kept, 0.75)),
    trimmedMean: Math.round(trimmed.reduce((a, b) => a + b, 0) / trimmed.length),
  };
}

export interface Sample { id: string; shopName: string | null; price: number }

/**
 * Prices that go into computeStats: a shop counts once per product (its median asking price),
 * since dealers repost the same phone 100+ times with prices nudged by a rupee; private
 * sellers count once per ad. Mirrors public.recompute_price_stats().
 */
export function sellerSamples(ads: Sample[]): number[] {
  const byShop = new Map<string, number[]>();
  const out: number[] = [];
  for (const a of ads) {
    if (!a.shopName) { out.push(a.price); continue; }
    const list = byShop.get(a.shopName) ?? [];
    list.push(a.price);
    byShop.set(a.shopName, list);
  }
  for (const prices of byShop.values()) out.push(quantile(prices.sort((a, b) => a - b), 0.5));
  return out;
}

/** Percent below median (positive = cheaper than market). */
export function pctBelow(price: number, median: number): number {
  return Math.round(((median - price) / median) * 1000) / 10;
}

/** At least minPct below market and, when set, at least minRs rupees below it. */
export interface Tier { name: string; minPct: number; minRs?: number }

export const DEFAULT_DEAL_TIERS: Tier[] = [
  { name: 'Deal', minPct: 10, minRs: 5_000 },
  { name: 'Great', minPct: 20, minRs: 10_000 },
  { name: 'AAA', minPct: 30, minRs: 20_000 },
];
export const DEFAULT_SUSPICIOUS_PCT = 45;
export const DEFAULT_DAMAGED_TIERS: Tier[] = [
  { name: 'Slightly low', minPct: 10 },
  { name: 'Low', minPct: 30 },
  { name: 'Very low', minPct: 50 },
];

/** Highest tier whose minPct, and minRs given the rupee gap, the ad meets; or null. */
export function tierFor(pct: number, tiers: Tier[], gap = Infinity): string | null {
  let best: Tier | null = null;
  for (const t of tiers) {
    if (pct >= t.minPct && gap >= (t.minRs ?? 0) && (!best || t.minPct > best.minPct)) best = t;
  }
  return best?.name ?? null;
}

export type Bucket =
  | { feed: 'deals'; tier: string; pct: number }
  | { feed: 'suspicious'; pct: number }
  | { feed: 'damaged'; tier: string; pct: number }
  | { feed: 'none'; pct: number | null; why: string };

export type Severity = 'minor' | 'major' | 'critical';
const SEVERITY_RANK: Record<Severity, number> = { minor: 1, major: 2, critical: 3 };

export interface ScoreInput {
  price: number | null;
  stats: Stats | null;
  defective: boolean; // any fault or lock
  severity?: Severity | null; // worst one; faults below damagedFrom stay in the normal feeds
  replica: boolean;
  notPhone: boolean;
}

export interface ScoreSettings { dealTiers: Tier[]; suspiciousPct: number; damagedTiers: Tier[]; damagedFrom?: Severity }

export const DEFAULT_SETTINGS: ScoreSettings = {
  dealTiers: DEFAULT_DEAL_TIERS, suspiciousPct: DEFAULT_SUSPICIOUS_PCT, damagedTiers: DEFAULT_DAMAGED_TIERS, damagedFrom: 'major',
};

export function bucket(x: ScoreInput, s: ScoreSettings = DEFAULT_SETTINGS): Bucket {
  if (x.price === null) return { feed: 'none', pct: null, why: 'no price' };
  if (!x.stats) return { feed: 'none', pct: null, why: 'not enough data' };
  if (x.replica || x.notPhone) return { feed: 'none', pct: null, why: x.replica ? 'replica' : 'not a phone' };
  const pct = pctBelow(x.price, x.stats.median);
  const gap = x.stats.median - x.price; // rupees below market
  const damaged = x.defective && SEVERITY_RANK[x.severity ?? 'critical'] >= SEVERITY_RANK[s.damagedFrom ?? 'major'];
  if (damaged) {
    const tier = tierFor(pct, s.damagedTiers, gap);
    return tier ? { feed: 'damaged', tier, pct } : { feed: 'none', pct, why: 'defective, not cheap' };
  }
  if (pct > s.suspiciousPct) return { feed: 'suspicious', pct };
  const tier = tierFor(pct, s.dealTiers, gap);
  return tier ? { feed: 'deals', tier, pct } : { feed: 'none', pct, why: 'not below market' };
}
