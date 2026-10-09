// Dealz shop relay (Deno Deploy). Some shops block requests from Supabase's servers, so this reads
// their product feeds from here and hands the raw items to Supabase (functions/shop-relay), which
// matches, stores and schedules them like every other shop. Which shops come here is a setting in
// the database (shops.via = 'relay'), so a newly blocked shop needs no change here.
//
// Same manners as the Supabase reader: robots.txt checked every run, at least 3 s between
// requests (more if the shop's crawl-delay asks), and a 429 / 5xx is waited out, not retried hard.
//
// Env (Deno Deploy dashboard): RELAY_SECRET, the same value as the Supabase function secret.

import { politeFetch, robotsRule } from '../scraper/src/robots.ts';
import { parseShopify, parseWoo, type RawShopItem } from '../scraper/src/shops.ts';

const ENDPOINT = 'https://erhrfqcbgjjepxiuupdj.supabase.co/functions/v1/shop-relay';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36';
const PAGE = 100;              // products per feed page
const RUN_BUDGET_MS = 120_000; // per scheduled run
const SHOPS_PER_RUN = 3;

interface Shop { id: string; website: string; feed: 'woo' | 'shopify'; cursor: string }

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-relay-secret': Deno.env.get('RELAY_SECRET') ?? '' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000), // a slow database must not keep the relay running (billed by memory time)
  });
  if (!res.ok) throw new Error(`shop-relay ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return await res.json() as T;
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** One shop: feed pages from its cursor until the read finishes or the time is up. */
async function readShop(shop: Shop, until: number) {
  const robots = await fetch(`${shop.website}/robots.txt`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) })
    .then(r => (r.ok ? r.text() : '')).catch(() => '');
  let cursor: string | null = shop.cursor;
  try {
    while (cursor && Date.now() < until) {
      const [phase, pageStr]: string[] = cursor.split(':');
      const page: number = Number(pageStr);
      const path = shop.feed === 'woo' ? '/wp-json/wc/store/v1/products' : '/products.json';
      const rule = robotsRule(robots, path);
      if (rule.blocked) throw new Error(`robots.txt disallows ${path}`);
      const url: string = shop.feed === 'woo'
        ? `${shop.website}${path}?type=${phase}&per_page=${PAGE}&page=${page}`
        : `${shop.website}${path}?limit=${PAGE}&page=${page}`;
      const res: Response = await politeFetch(url, UA);
      const data: unknown = res.ok ? await res.json() : res.status === 400 ? [] : null;
      if (data === null) throw new Error(`HTTP ${res.status} on ${url}`);
      const items: RawShopItem[] = shop.feed === 'woo' ? parseWoo(data) : parseShopify(data, shop.website);
      const raw: number = shop.feed === 'woo' ? (data as unknown[]).length : ((data as { products?: unknown[] }).products ?? []).length;
      cursor = raw >= PAGE ? `${phase}:${page + 1}` : phase === 'simple' ? 'variation:1' : null;
      await call({ action: 'ingest', shop: shop.id, items, cursor });
      if (cursor) await sleep(Math.max(3000, rule.delay * 1000));
    }
    console.log(`${shop.id}: ${cursor ? `continues at ${cursor}` : 'read finished'}`);
  } catch (e) {
    console.error(shop.id, e);
    await call({ action: 'ingest', shop: shop.id, error: String(e).slice(0, 300) }).catch(err => console.error(err));
  }
}

async function run() {
  if (!Deno.env.get('RELAY_SECRET')) return console.error('RELAY_SECRET is not set');
  const until = Date.now() + RUN_BUDGET_MS;
  for (let n = 0; n < SHOPS_PER_RUN && Date.now() < until; n++) {
    const shop = await call<Shop | null>({ action: 'next' });
    if (!shop) break;
    await readShop(shop, until);
  }
}

// Every 4 hours (Deno Deploy's free plan bills memory time, and each shop is read once a day, a full
// read taking under a minute); Supabase decides which shop (if any) is due.
Deno.cron('shop relay', '7 */4 * * *', run);

// A plain page so the deployment has something to answer; it triggers nothing.
Deno.serve(() => new Response('Dealz shop relay'));
