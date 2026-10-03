export function rs(n: number | null | undefined): string {
  if (n == null) return 'Price on call';
  return 'Rs ' + n.toLocaleString('en-US');
}

/** Rupees between the market median and this price ("Rs 45,750"); null when either is missing. */
export function rsGap(median: number | null | undefined, price: number | null | undefined): string | null {
  if (median == null || price == null) return null;
  return rs(Math.abs(median - price));
}

/** "−30.5% · Rs 45,750 below" (or "above") for cards and badges. */
export function pctAndRs(pct: number | null | undefined, median: number | null | undefined, price: number | null | undefined): string {
  if (pct == null) return '';
  const gap = rsGap(median, price);
  const sign = pct >= 0 ? '−' : '+';
  return `${sign}${Math.abs(pct).toFixed(1)}%${gap ? ` · ${gap} ${pct >= 0 ? 'below' : 'above'}` : ''}`;
}

/** 143750 -> "144k", 1250000 -> "1.25M" (compact labels for ranges). */
export function rsShort(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '';
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

/** Hotlink an ikman photo (we never re-host them): base/slug/id/w/h/fitted.jpg */
export function photoUrl(base: string | null, slug: string, id: string | undefined, w = 320, h = 240): string | null {
  if (!base || !id) return null;
  return `${base}/${slug}/${id}/${w}/${h}/fitted.jpg`;
}

/** "galaxy-s24-ultra" -> "Galaxy S24 Ultra" when no proper label is at hand. */
export function humanize(key: string | null | undefined): string {
  if (!key) return '';
  return key.split('-').map(w => (/\d/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(' ');
}

/** Screen / display replaced, from the ad's notes ("display replaced", "screen changed", "LCD replacement"). */
export function screenReplaced(notes: string[] | null | undefined): boolean {
  return (notes ?? []).some(n => /\b(screen|display|lcd|oled|panel)\b.*\b(replac|chang)|\b(replac|chang)\w*\b.*\b(screen|display|lcd|oled|panel)\b/i.test(n));
}

/** 36.4 -> "36%" (badges: whole numbers read faster) */
export function pctShort(pct: number): string {
  return `${Math.round(Math.abs(pct))}%`;
}

/** ikman titles end in "(Used)" / "(Brand New)"; the card already shows the condition. */
export function cleanTitle(title: string): string {
  return title.replace(/\s*\((used|brand new|new|refurbished|reconditioned)\)\s*$/i, '')
    .replace(/(\D)\s+GB\b/gi, '$1') // "iPhone 11 GB" when the seller left storage blank
    .trim();
}

/** "0771234567" -> "077 123 4567" */
export function phoneDisplay(n: string): string {
  const m = n.match(/^(0\d{2})(\d{3})(\d{4})$/);
  return m ? `${m[1]} ${m[2]} ${m[3]}` : n;
}

/** Sri Lankan number in international form for WhatsApp links: "0771234567" -> "94771234567" */
export function phoneIntl(n: string): string {
  const d = n.replace(/\D/g, '');
  return d.startsWith('0') ? `94${d.slice(1)}` : d;
}
