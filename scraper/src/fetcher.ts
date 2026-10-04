// Polite fetcher for ikman: one request at a time, delay between requests,
// backoff on 5xx, hard stop on 403/429. Only builds robots-allowed URLs
// (path slices + plain `page`, never sort/filters/query/type params).

import { IKMAN } from './parse.ts';

export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36';

/** ikman silently serves page 1 for any page above this. */
export const MAX_PAGE = 400;

export class BlockedError extends Error {}
/** 404 / 410: the ad (or page) no longer exists. */
export class GoneError extends Error {}

export interface FetcherOptions { delayMs?: number; jitterMs?: number; retries?: number; timeoutMs?: number; log?: (m: string) => void }

export class Fetcher {
  private last = 0;
  requests = 0;
  private delayMs: number;
  private jitterMs: number;
  private retries: number;
  private timeoutMs: number;
  private log: (m: string) => void;

  constructor(o: FetcherOptions = {}) {
    this.delayMs = o.delayMs ?? 2500;
    this.jitterMs = o.jitterMs ?? 1500;
    this.retries = o.retries ?? 3;
    this.timeoutMs = o.timeoutMs ?? 20000;
    this.log = o.log ?? (() => {});
  }

  async get(url: string): Promise<string> {
    assertAllowed(url);
    for (let attempt = 0; ; attempt++) {
      const wait = this.last + this.delayMs + Math.random() * this.jitterMs - Date.now();
      if (wait > 0) await sleep(wait);
      this.last = Date.now();
      this.requests++;
      let res: Response;
      try {
        res = await fetch(url, {
          headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (e) {
        if (attempt >= this.retries) throw e;
        this.log(`network error ${url}: ${e}; retrying`);
        await sleep(2000 * 2 ** attempt);
        continue;
      }
      if (!res.ok) await res.body?.cancel(); // release the connection before throwing / retrying
      if (res.status === 403 || res.status === 429) throw new BlockedError(`${res.status} on ${url}`);
      if (res.status === 404 || res.status === 410) throw new GoneError(`${res.status} on ${url}`);
      if (res.status >= 500 && attempt < this.retries) {
        this.log(`${res.status} on ${url}; retrying`);
        await sleep(2000 * 2 ** attempt);
        continue;
      }
      if (!res.ok) throw new Error(`${res.status} on ${url}`);
      return await res.text();
    }
  }
}

export function assertAllowed(url: string): void {
  const u = new URL(url);
  if (u.origin !== IKMAN) return;
  // Only `page` is ever sent; everything else is either disallowed by robots.txt or unneeded.
  for (const p of u.searchParams.keys()) if (p !== 'page') throw new Error(`param ${p} not allowed in ${url}`);
  if (u.pathname.includes('--')) throw new Error(`disallowed path ${url}`);
}

/**
 * Listing URL. `condition` uses ikman's /c/ path form.
 *   listUrl({}) -> /en/ads/sri-lanka/mobile-phones
 *   listUrl({location:'colombo', condition:'used', brand:'apple', page:2})
 *     -> /en/ads/c/colombo/mobile-phones/used/apple?page=2
 */
export function listUrl(o: {
  location?: string; category?: string; condition?: 'new' | 'used' | 'refurbished';
  brand?: string; model?: string; page?: number;
}): string {
  const loc = o.location ?? 'sri-lanka';
  const cat = o.category ?? 'mobile-phones';
  const parts = o.condition ? ['c', loc, cat, o.condition] : [loc, cat];
  if (o.brand) parts.push(o.brand);
  if (o.brand && o.model) parts.push(o.model);
  const page = o.page && o.page > 1 ? `?page=${o.page}` : '';
  if (o.page && o.page > MAX_PAGE) throw new Error(`page ${o.page} beyond ikman cap ${MAX_PAGE}`);
  return `${IKMAN}/en/ads/${parts.join('/')}${page}`;
}

/** ikman's VGA Cards section (an item type of Computer Accessories, as a plain path robots.txt allows). */
export function gpuListUrl(page = 1): string {
  if (page > MAX_PAGE) throw new Error(`page ${page} beyond ikman cap ${MAX_PAGE}`);
  return `${IKMAN}/en/ads/i/sri-lanka/computer-accessories/vga-cards${page > 1 ? `?page=${page}` : ''}`;
}

export function adUrl(slug: string): string {
  return `${IKMAN}/en/ad/${slug}`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}
