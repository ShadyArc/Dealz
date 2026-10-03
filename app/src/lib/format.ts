export function rs(n: number | null | undefined): string {
  if (n == null) return 'Price on call';
  return 'Rs ' + n.toLocaleString('en-US');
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
