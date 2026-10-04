// shop-relay: the Supabase side of the shop relay (relay/main.ts on Deno Deploy). Some shops block
// requests from Supabase's servers (their Cloudflare rate-limits the shared address range), so a
// relay elsewhere fetches their product feed and hands the raw items over here. Matching, storing
// and scheduling stay in Supabase; the relay only fetches.
//
//   POST {action: 'next'}   -> the next due relay shop {id, website, feed, cursor}, or null
//   POST {action: 'ingest', shop, items, cursor, error?}
//                           -> items matched (shops.ts) and stored like any other read
// Auth: x-relay-secret must equal the RELAY_SECRET function secret. The relay never holds a database key.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { Taxonomy } from '../../../scraper/src/identify.ts';
import { type RawShopItem, shopRow } from '../../../scraper/src/shops.ts';

const MAX_ITEMS = 2000;

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

/** Constant-time string compare. */
function same(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async req => {
  const secret = Deno.env.get('RELAY_SECRET') ?? '';
  if (secret.length < 24) return json({ error: 'relay not configured' }, 503);
  if (req.method !== 'POST' || !same(req.headers.get('x-relay-secret') ?? '', secret)) return json({ error: 'forbidden' }, 403);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: 'bad json' }, 400); }

  try {
    if (body.action === 'next') {
      const s = await rpc<Record<string, unknown> | null>('shop_take', { p_via: 'relay' });
      return json(s && { id: s.id, website: s.website, feed: s.feed, cursor: s.cursor });
    }
    if (body.action === 'ingest') {
      const shop = String(body.shop ?? '');
      const { data: s } = await db.from('shops').select('id, via, website').eq('id', shop).maybeSingle();
      if (!s || s.via !== 'relay') return json({ error: 'not a relay shop' }, 400);
      const cursor = typeof body.cursor === 'string' && /^[a-z]+:\d{1,4}$/.test(body.cursor) ? body.cursor : null;
      if (typeof body.error === 'string') {
        await rpc('shop_ingest', { p_shop: shop, p_rows: [], p_cursor: null, p_error: `relay: ${body.error}`.slice(0, 500) });
        return json({ ok: true });
      }
      const items = (Array.isArray(body.items) ? body.items : []).slice(0, MAX_ITEMS).map(clean).filter((i): i is RawShopItem => !!i)
        .filter(i => i.url.startsWith(s.website));          // only this shop's own pages
      const tax = await loadTaxonomy();
      await rpc('shop_ingest', { p_shop: shop, p_rows: items.map(i => shopRow(i, tax)), p_cursor: cursor });
      return json({ ok: true, stored: items.length });
    }
    return json({ error: 'unknown action' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: 'failed' }, 500);
  }
});

/** Item from the relay -> RawShopItem with sane types and lengths, or null. */
function clean(v: unknown): RawShopItem | null {
  const o = v as Record<string, unknown>;
  const str = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max) : '');
  const price = Number(o?.price);
  if (!o || !str(o.extId, 64) || !str(o.name, 300) || !(price > 0 && price < 50_000_000)) return null;
  const url = str(o.url, 500), image = str(o.image, 500);
  if (!/^https:\/\//.test(url)) return null;
  return {
    extId: str(o.extId, 64), name: str(o.name, 300), attrs: str(o.attrs, 500), url,
    image: /^https:\/\//.test(image) ? image : null, price, inStock: o.inStock === true,
  };
}

/** ikman's phone model list, for matching shop phones (same as shop-prices). */
async function loadTaxonomy(): Promise<Taxonomy> {
  const byBrand = new Map<string, { key: string; label: string; count: number; models: { key: string; label: string; count: number }[] }>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('model_taxonomy')
      .select('brand, brand_label, ikman_key, model_label, ad_count').order('brand').order('ikman_key').range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) {
      let b = byBrand.get(r.brand);
      if (!b) byBrand.set(r.brand, (b = { key: r.brand, label: r.brand_label, count: 0, models: [] }));
      b.models.push({ key: r.ikman_key, label: r.model_label, count: r.ad_count });
    }
    if (!data || data.length < 1000) break;
  }
  return new Taxonomy([...byBrand.values()]);
}
