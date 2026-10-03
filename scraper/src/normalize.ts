// Text normalisation: prices, storage/RAM, condition, model keys.

export type Condition = 'new' | 'used' | 'refurbished' | 'unknown';

/** "Rs 123,900" -> 123900. Returns null for missing/placeholder prices. */
export function parsePrice(raw: string | null | undefined): number | null {
  if (!raw) return null;
  if (!/^\s*Rs\b/i.test(raw)) return null; // other currencies / "Negotiable" etc.
  const digits = raw.replace(/[^0-9]/g, '');
  if (!digits) return null;
  const n = Number(digits);
  if (!isPlaceholderPrice(n)) return n;
  return null;
}

const PLACEHOLDERS = new Set([1, 12, 123, 1234, 12345, 123456, 1234567, 111111, 999999, 1111111, 9999999]);

export function isPlaceholderPrice(n: number): boolean {
  if (n < 1000) return true; // no real phone sells below Rs 1,000
  if (n > 2_000_000) return true; // above any phone on ikman
  return PLACEHOLDERS.has(n);
}

/** Title suffix "(Used)" / "(Brand New)" / "(Refurbished)". */
export function conditionFromTitle(title: string): Condition {
  const m = title.match(/\((Used|Brand New|New|Refurbished)\)\s*$/i);
  if (!m) return 'unknown';
  const c = m[1].toLowerCase();
  if (c === 'used') return 'used';
  if (c === 'refurbished') return 'refurbished';
  return 'new';
}

export function conditionFromKey(key: string | undefined): Condition {
  if (key === 'used' || key === 'new' || key === 'refurbished') return key;
  return 'unknown';
}

const VALID_STORAGE = [16, 32, 64, 128, 256, 512, 1024, 2048];
const VALID_RAM = [1, 2, 3, 4, 6, 8, 10, 12, 16, 18, 24];

export interface Memory { storageGb: number | null; ramGb: number | null }

/**
 * Parse storage/RAM from free text ("256GB 5G", "12/256GB", "8GB RAM", "1TB",
 * "128GB/256GB" -> ambiguous, returns null storage). Works on titles and slugs.
 */
export function parseMemory(text: string): Memory {
  const t = text.toLowerCase().replace(/-/g, ' ');
  let ramGb: number | null = null;
  let storageGb: number | null = null;

  // "8gb ram" / "ram 8gb"
  const ramM = t.match(/\b(\d{1,2})\s*gb\s*ram\b/) || t.match(/\bram\s*(\d{1,2})\s*gb\b/);
  if (ramM && VALID_RAM.includes(Number(ramM[1]))) ramGb = Number(ramM[1]);

  // "12/256", "8+256GB": RAM/storage pair (space-separated pairs are ambiguous: "Pixel 8 128GB")
  const caps: number[] = [];
  for (const m of t.matchAll(/\b(\d{1,2})\s*(?:gb)?\s*[\/+]\s*(\d{2,4})\s*(gb|tb)?\b/g)) {
    if (VALID_RAM.includes(Number(m[1])) && VALID_STORAGE.includes(Number(m[2]))) {
      ramGb ??= Number(m[1]);
      caps.push(Number(m[2]));
    }
  }
  for (const m of t.matchAll(/\b(\d{1,4})\s*(gb|tb)\b(?!\s*ram)/g)) {
    const n = m[2] === 'tb' ? Number(m[1]) * 1024 : Number(m[1]);
    if (VALID_STORAGE.includes(n)) caps.push(n);
  }
  const distinct = [...new Set(caps)];
  // several distinct capacities ("128GB/256GB") = multi-variant dealer ad -> unknown
  if (distinct.length === 1) storageGb = distinct[0];
  return { storageGb, ramGb };
}

/** "8 GB" / "256gb" / "1tb" property values -> number of GB. */
export function parseGbValue(v: string | undefined): number | null {
  if (!v) return null;
  const m = v.toLowerCase().replace(/\s/g, '').match(/^(\d+(?:\.\d+)?)(gb|tb|mb)$/);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === 'tb' ? n * 1024 : m[2] === 'mb' ? n / 1024 : n;
}

/** ikman model keys: "apple-iphone-13-pro" and "iphone-17-pro-max" -> "iphone-13-pro". */
export function canonicalModelKey(brandKey: string, modelKey: string): string {
  const prefix = `${brandKey}-`;
  return modelKey.startsWith(prefix) ? modelKey.slice(prefix.length) : modelKey;
}

/** Remove brand, condition suffix and memory tokens from a title to get a rough model string. */
export function roughModelFromTitle(title: string, brandLabel?: string): string {
  let t = title.replace(/\((Used|Brand New|New|Refurbished)\)\s*$/i, '');
  if (brandLabel) t = t.replace(new RegExp(`^\\s*${escapeRe(brandLabel)}\\s+`, 'i'), '');
  t = t.replace(/\b\d{1,2}\s*(gb)?\s*[\/+]\s*\d{2,4}\s*(gb|tb)?\b/gi, '');
  t = t.replace(/\b\d{1,4}\s*(gb|tb)\b(\s*ram)?/gi, '');
  return t.replace(/\s+/g, ' ').trim();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** "apple-iphone-13-pro-256gb-used-for-sale-kurunegala-519" -> "apple-iphone-13-pro-256gb" */
export function slugEdition(slug: string): string {
  const i = slug.search(/-(used|brand-new|new|refurbished)-for-sale-/);
  return i === -1 ? slug : slug.slice(0, i);
}
