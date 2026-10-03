// shop-prices: one pg_cron tick of the Shops tab reader. Picks the shop that is due
// (public.shop_next), reads up to PAGES pages of its product feed, 3 s apart, and stores them
// (public.shop_ingest). A full read spans several ticks; each shop is read about once a day.
// robots.txt is checked on every tick. Called by public.shop_invoke() with x-crawl-secret.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { Taxonomy } from '../../../scraper/src/identify.ts';
import { parseShopify, parseWoo, type RawShopItem, shopRow } from '../../../scraper/src/shops.ts';

const PAGES = 6;
const WOO_PAGE = 100;
const SHOPIFY_PAGE = 100;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

interface Shop { id: string; website: string; feed: 'woo' | 'shopify'; cursor: string }

Deno.serve(async req => {
  const ok = await rpc<boolean>('crawl_secret_ok', { p_secret: req.headers.get('x-crawl-secret') ?? '' }).catch(() => false);
  if (!ok) return new Response('forbidden', { status: 403 });
  EdgeRuntime.waitUntil(tick().catch(e => console.error(e)));
  return new Response('started', { status: 202 });
});

async function tick() {
  const shop = await rpc<Shop | null>('shop_next');
  if (!shop) return;
  try {
    const robots = await fetch(`${shop.website}/robots.txt`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) })
      .then(r => (r.ok ? r.text() : '')).catch(() => '');
    const tax = await loadTaxonomy();
    let cursor: string | null = shop.cursor;
    const started = Date.now();
    // stop starting pages after 90 s; the next tick continues from the cursor
    for (let n = 0; n < PAGES && cursor && Date.now() - started < 90_000; n++) {
      const [phase, pageStr]: string[] = cursor.split(':');
      const page: number = Number(pageStr);
      const path = shop.feed === 'woo' ? '/wp-json/wc/store/v1/products' : '/products.json';
      const rule = robotsRule(robots, path);
      if (rule.blocked) throw new Error(`robots.txt disallows ${path}`);
      const url: string = shop.feed === 'woo'
        ? `${shop.website}${path}?type=${phase}&per_page=${WOO_PAGE}&page=${page}`
        : `${shop.website}${path}?limit=${SHOPIFY_PAGE}&page=${page}`;
      const res: Response = await politeFetch(url);
      // WooCommerce answers 400 for a page past the end
      const json: unknown = res.ok ? await res.json() : res.status === 400 ? [] : null;
      if (json === null) throw new Error(`HTTP ${res.status} on ${url}`);
      const items: RawShopItem[] = shop.feed === 'woo' ? parseWoo(json) : parseShopify(json, shop.website);
      const raw: number = shop.feed === 'woo' ? (json as unknown[]).length : ((json as { products?: unknown[] }).products ?? []).length;
      const full: boolean = raw >= (shop.feed === 'woo' ? WOO_PAGE : SHOPIFY_PAGE);
      cursor = full ? `${phase}:${page + 1}` : phase === 'simple' ? 'variation:1' : null;
      await rpc('shop_ingest', { p_shop: shop.id, p_rows: items.map(i => shopRow(i, tax)), p_cursor: cursor });
      if (cursor) await new Promise(r => setTimeout(r, Math.max(3000, rule.delay * 1000)));
    }
    console.log(`${shop.id}: ${cursor ? `continues at ${cursor}` : 'read finished'}`);
  } catch (e) {
    console.error(shop.id, e);
    await rpc('shop_ingest', { p_shop: shop.id, p_rows: [], p_cursor: null, p_error: String(e) }).catch(err => console.error(err));
  }
}

/** GET with a retry on 429 / 5xx: waits as long as Retry-After asks (10 s, then 30 s, at most 60 s). */
async function politeFetch(url: string): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en' }, signal: AbortSignal.timeout(30000) });
    if ((res.status !== 429 && res.status < 500) || attempt >= 2) return res;
    await res.body?.cancel();
    const after = Number(res.headers.get('retry-after'));
    await new Promise(r => setTimeout(r, Math.min(60, after > 0 ? after : attempt === 0 ? 10 : 30) * 1000));
  }
}

/** The "*" group's rule for a path: longest match wins, Allow wins ties. */
function robotsRule(txt: string, path: string): { blocked: boolean; delay: number } {
  const groups: { uas: string[]; rules: { allow: boolean; pat: string }[]; delay: number }[] = [];
  let cur: (typeof groups)[number] | null = null;
  let lastUa = false;
  for (const raw of txt.split('\n')) {
    const l = raw.replace(/#.*/, '').trim();
    const i = l.indexOf(':');
    if (i < 0) continue;
    const k = l.slice(0, i).trim().toLowerCase(), v = l.slice(i + 1).trim();
    if (k === 'user-agent') {
      if (!lastUa) groups.push(cur = { uas: [], rules: [], delay: 0 });
      cur!.uas.push(v.toLowerCase());
      lastUa = true;
      continue;
    }
    lastUa = false;
    if (!cur) continue;
    if ((k === 'allow' || k === 'disallow') && v) cur.rules.push({ allow: k === 'allow', pat: v });
    if (k === 'crawl-delay') cur.delay = Number(v) || 0;
  }
  const mine = groups.filter(g => g.uas.includes('*'));
  const toRe = (p: string) => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
  let best: { allow: boolean; pat: string } | null = null;
  for (const r of mine.flatMap(g => g.rules)) {
    if (toRe(r.pat).test(path) && (!best || r.pat.length > best.pat.length || (r.pat.length === best.pat.length && r.allow))) best = r;
  }
  return { blocked: !!best && !best.allow, delay: Math.max(0, ...mine.map(g => g.delay)) };
}

/** ikman's phone model list (kept current by the crawler), for matching shop phones. */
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
