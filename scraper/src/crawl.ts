// Crawl strategies.
//  - freshPoll: newest pages of the whole category (for push alerts).
//  - backfill: every ad, recursively slicing so no slice exceeds ikman's 400-page cap.
//    Split order: brand -> condition -> district -> city. (Model slices are not used:
//    newer model keys without a brand prefix, e.g. "iphone-16", return a 500.)

import { type Fetcher, listUrl, MAX_PAGE } from './fetcher.ts';
import { type ListItem, type ListPage, type LocationNode, parseListPage } from './parse.ts';

export interface Slice {
  location?: string;
  condition?: 'new' | 'used' | 'refurbished';
  brand?: string;
}

export function sliceLabel(s: Slice): string {
  return [s.location ?? 'sri-lanka', s.condition ?? '*', s.brand ?? '*'].join('/');
}

export interface PageResult { slice: Slice; page: number; data: ListPage }

/**
 * ikman's Cloudflare cache keeps each list page for hours (the newest-phones page has been seen 9 h
 * old), so the newest ads can sit unseen on page 1. Every slice page has its own cache timer, so the
 * poll also reads a few of these, in rotation: a new ad shows up on its condition page and its
 * district page too, and whichever of them is fresh brings it in. Busiest districts first.
 */
export const FRESH_SLICES: Slice[] = [
  { condition: 'used' }, { location: 'colombo' }, { location: 'gampaha' },
  { condition: 'new' }, { location: 'kandy' }, { location: 'kurunegala' },
  { location: 'kalutara' }, { location: 'galle' }, { location: 'matara' },
  { location: 'ratnapura' }, { location: 'kegalle' }, { location: 'anuradhapura' },
  { location: 'badulla' }, { location: 'puttalam' }, { location: 'hambantota' },
];

/** The `count` slices to read on poll number `tick` (consecutive polls continue the rotation). */
export function freshSlices(tick: number, count = 3): Slice[] {
  const n = FRESH_SLICES.length;
  const start = ((tick * count) % n + n) % n;
  return Array.from({ length: Math.min(count, n) }, (_, i) => FRESH_SLICES[(start + i) % n]);
}

/** Most ads one slice can expose (ikman's page cap x 25 per page). */
export const CAP = MAX_PAGE * 25;

export async function* freshPoll(f: Fetcher, pages = 2): AsyncGenerator<PageResult> {
  for (let page = 1; page <= pages; page++) {
    const data = parseListPage(await f.get(listUrl({ page })));
    yield { slice: {}, page, data };
  }
}

export interface BackfillOptions {
  root?: Slice;
  maxPagesPerSlice?: number; // for sampling runs
  onSlice?: (s: Slice, total: number, action: 'crawl' | 'split' | 'error', note?: string) => void;
}

export async function* backfill(f: Fetcher, o: BackfillOptions = {}): AsyncGenerator<PageResult> {
  yield* crawlSlice(f, o.root ?? {}, o, null);
}

async function* crawlSlice(f: Fetcher, s: Slice, o: BackfillOptions, districts: LocationNode[] | null): AsyncGenerator<PageResult> {
  const first = parseListPage(await f.get(listUrl({ ...s })));
  if (!first.ok) {
    o.onSlice?.(s, 0, 'error', first.error);
    return;
  }
  districts ??= first.districts;
  if (first.total <= CAP) {
    o.onSlice?.(s, first.total, 'crawl');
    yield { slice: s, page: 1, data: first };
    const pages = Math.min(Math.ceil(first.total / first.pageSize), MAX_PAGE, o.maxPagesPerSlice ?? Infinity);
    for (let page = 2; page <= pages; page++) {
      const data = parseListPage(await f.get(listUrl({ ...s, page })));
      if (data.activePage !== page) break; // ikman reset us to page 1: past the end
      yield { slice: s, page, data };
    }
    return;
  }
  o.onSlice?.(s, first.total, 'split');
  for (const child of splitSlice(s, first, districts)) yield* crawlSlice(f, child, o, districts);
}

/** Child slices of a slice that is over the cap. Every list page carries the full district tree. */
export function splitSlice(s: Slice, page: ListPage, districts: LocationNode[] = page.districts): Slice[] {
  if (!s.brand) return page.brands.filter(b => b.count > 0).map(b => ({ ...s, brand: b.key }));
  if (!s.condition) {
    return Object.entries(page.conditionCounts)
      .filter(([, n]) => n > 0)
      .map(([c]) => ({ ...s, condition: c as Slice['condition'] }));
  }
  if (!s.location || s.location === 'sri-lanka') return districts.map(d => ({ ...s, location: d.slug }));
  const d = districts.find(x => x.slug === s.location);
  if (d && d.children.length) return d.children.map(c => ({ ...s, location: c }));
  throw new Error(`cannot split slice ${sliceLabel(s)} (${page.total} ads) any further`);
}

/** Unique ads across pages (pinned top ads repeat on every page). */
export function dedupe(items: ListItem[]): ListItem[] {
  const m = new Map<string, ListItem>();
  for (const it of items) if (!m.has(it.id)) m.set(it.id, it);
  return [...m.values()];
}
