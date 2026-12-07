// Data access. Everything goes through the views/tables RLS lets the publishable key read:
// my_feed (every active ad, feed + tier worked out with the signed-in account's levels), listings, listing_market, products, price_history, location_options,
// deal_brands, scraper_health, app_settings (read + update).
import { supabase } from './supabase';

export type Feed = 'deals' | 'suspicious' | 'damaged';
/** my_feed also returns ads that are in no feed (priced normally, or no market yet); my_deals is the
 *  same for ads already below market only, much faster: the Deals / Damaged / Suspicious tabs use it. */
export type AnyFeed = Feed | 'none';
export type Sort = 'best' | 'newest' | 'price';

export interface FeedAd {
  id: string;
  url: string;
  slug: string;
  title: string;
  brand: string | null;
  model: string | null;
  storage_gb: number | null;
  condition: string | null;
  price_lkr: number | null;
  location_city: string | null;
  location_district: string | null;
  is_member: boolean | null;
  shop_name: string | null;
  image_base: string | null;
  image_ids: string[];
  first_seen_at: string;
  feed: AnyFeed;
  tier: string | null;
  pct_below_median: number | null;
  defect_severity: 'minor' | 'major' | 'critical' | null;
  defect_reasons: string[];
  /** not faults: "display replaced", "battery health 86%", "no box" (AI or keyword pass) */
  soft_notes: string[];
  is_locked: boolean;
  median: number | null;
  sample_size: number | null;
}

const FEED_COLS =
  'id,url,slug,title,brand,model,storage_gb,condition,price_lkr,location_city,location_district,is_member,shop_name,' +
  'image_base,image_ids,first_seen_at,feed,tier,pct_below_median,defect_severity,defect_reasons,soft_notes,is_locked,median,sample_size';

/** What the feeds show: phones, or graphics cards (ikman VGA Cards). */
export type Category = 'phone' | 'gpu';
export const CATEGORY_ID: Record<Category, number> = { phone: 2003, gpu: 9021 };

export interface FeedFilters {
  /** phones unless set */
  category?: Category;
  district: string | null;
  brands: string[];
  minPrice: number | null;
  maxPrice: number | null;
  sort: Sort;
}

export const PAGE = 30;

// my_feed is a view, so query builders are typed loosely here.
function applyFilters(q: any, f: FeedFilters) {
  const category = f.category ?? 'phone';
  q = q.eq('category_id', CATEGORY_ID[category]);
  if (f.district) q = q.eq('location_district', f.district);
  if (category === 'phone' && f.brands.length) q = q.in('brand', f.brands); // phone brands only
  if (f.minPrice != null) q = q.gte('price_lkr', f.minPrice);
  if (f.maxPrice != null) q = q.lte('price_lkr', f.maxPrice);
  return q;
}

export async function fetchFeed(feed: Feed, f: FeedFilters, opts: { tier?: string | null; showLocked?: boolean; offset: number }) {
  let q: any = supabase.from('my_deals').select(FEED_COLS).eq('feed', feed);
  if (opts.tier) q = q.eq('tier', opts.tier);
  if (feed === 'damaged' && !opts.showLocked) q = q.eq('is_locked', false);
  q = applyFilters(q, f);
  if (f.sort === 'newest') q = q.order('first_seen_at', { ascending: false });
  else if (f.sort === 'price') q = q.order('price_lkr', { ascending: true });
  else q = q.order('pct_below_median', { ascending: false });
  const { data, error } = await q.order('id').range(opts.offset, opts.offset + PAGE - 1);
  if (error) throw new Error(error.message);
  return (data ?? []) as FeedAd[];
}

/** Ad counts of every feed and level in one request (server function my_feed_counts), with the
 *  same filters as the feeds: { deals: { all, AAA, Great, ... }, suspicious: { all }, damaged: { all, ... } }.
 *  One request instead of one per level: the small database can't run many at once. */
export type FeedCounts = Partial<Record<Feed, Record<string, number>>>;
export async function fetchFeedCounts(f: FeedFilters, showLocked = true): Promise<FeedCounts> {
  const category = f.category ?? 'phone';
  const { data, error } = await supabase.rpc('my_feed_counts', {
    p_category_id: CATEGORY_ID[category],
    p_district: f.district ?? null,
    p_brands: category === 'phone' && f.brands.length ? f.brands : null, // phone brands only
    p_min_price: f.minPrice ?? null,
    p_max_price: f.maxPrice ?? null,
    p_show_locked: showLocked,
  });
  if (error) throw new Error(error.message);
  return (data ?? {}) as FeedCounts;
}

/** Dealers repost the same phone at the same price many times: show one card per shop + phone + price. */
export interface FeedCard { ad: FeedAd; more: number }
export function groupReposts(ads: FeedAd[]): FeedCard[] {
  const out: FeedCard[] = [];
  const index = new Map<string, number>();
  for (const ad of ads) {
    const key = ad.shop_name ? [ad.shop_name, ad.brand, ad.model, ad.storage_gb, ad.condition, ad.price_lkr].join('|') : ad.id;
    const at = index.get(key);
    if (at == null) { index.set(key, out.length); out.push({ ad, more: 0 }); }
    else out[at].more++;
  }
  return out;
}

/** Search words as typed: lower-cased, symbols dropped ("iPhone13Pro 256GB" -> ["iphone13pro", "256gb"]). */
export function searchWords(q: string): string[] {
  return q.toLowerCase().replace(/[^a-z0-9+ ]+/g, ' ').split(/\s+/).filter(Boolean).slice(0, 6);
}

/**
 * Title regex for one word: starts at a word boundary, allows a space where letters meet digits
 * ("iphone13pro" ~ "iPhone 13 Pro", "256gb" ~ "256 GB"), and a word ending in a digit must end
 * there ("8" matches "Pixel 8", not "128GB" or "8GB").
 */
export function wordPattern(w: string): string {
  const body = w.replace(/\+/g, '\\+').replace(/([a-z])(?=\d)|(\d)(?=[a-z])/g, '$1$2\\s*');
  return `\\m${body}${/\d$/.test(w) ? '\\M' : ''}`;
}

export async function searchAds(q: string, opts: { dealsOnly: boolean; sort: Sort; offset: number }) {
  const words = searchWords(q);
  if (!words.length) return [];
  let r: any = supabase.from(opts.dealsOnly ? 'my_deals' : 'my_feed').select(FEED_COLS);
  for (const w of words) r = r.filter('title', 'imatch', wordPattern(w));
  if (opts.dealsOnly) r = r.eq('feed', 'deals');
  if (opts.sort === 'newest') r = r.order('first_seen_at', { ascending: false });
  else if (opts.sort === 'price') r = r.order('price_lkr', { ascending: true, nullsFirst: false });
  else r = r.order('pct_below_median', { ascending: false, nullsFirst: false });
  const { data, error } = await r.order('id').range(opts.offset, opts.offset + PAGE - 1);
  if (error) throw new Error(error.message);
  return (data ?? []) as FeedAd[];
}

export interface AdDetail extends Omit<FeedAd, 'median' | 'sample_size'> {
  description: string | null;
  attrs: Record<string, string> | null;
  posted_at: string | null;
  view_count: number | null;
  soft_notes: string[];
  is_replica: boolean;
  detail_fetched_at: string | null;
  /** set when Gemini read this title + description (M6); its verdict replaces the keyword one */
  llm_checked_at: string | null;
  status: 'active' | 'removed';
  /** 2003 phone, 9021 graphics card */
  category_id: number;
}

/** median = what private sellers ask (shop prices scaled down by the shop markup); shop_median = what shops ask */
export interface Market { median: number; p25: number; p75: number; sample_size: number; shop_median: number | null; low_price: number | null; label: string }

export async function fetchAd(id: string) {
  const { data: ad, error } = await supabase.from('listings')
    .select('id,url,slug,title,brand,model,storage_gb,condition,price_lkr,location_city,location_district,is_member,shop_name,' +
      'image_base,image_ids,first_seen_at,feed,tier,pct_below_median,defect_severity,defect_reasons,is_locked,' +
      'description,attrs,posted_at,view_count,soft_notes,is_replica,detail_fetched_at,llm_checked_at,status,category_id')
    .eq('id', id).single();
  if (error) throw new Error(error.message);
  // feed, level and % as this account sees them (its own levels and comparison price)
  const { data: mine } = await supabase.from('my_feed').select('feed,tier,pct_below_median').eq('id', id).maybeSingle();
  if (mine) Object.assign(ad, mine);
  const [{ data: m }, { data: history }] = await Promise.all([
    supabase.from('listing_market').select('market_product_id,median,p25,p75,sample_size,shop_median,low_price').eq('listing_id', id).maybeSingle(),
    supabase.from('price_history').select('seen_at,price_lkr').eq('listing_id', id).order('seen_at'),
  ]);
  let market: Market | null = null;
  if (m) {
    const { data: p } = await supabase.from('products').select('brand_label,model_label,storage_gb').eq('id', m.market_product_id).single();
    market = {
      median: m.median, p25: m.p25, p75: m.p75, sample_size: m.sample_size, shop_median: m.shop_median ?? null, low_price: m.low_price ?? null,
      label: p ? `${p.brand_label ?? ''} ${p.model_label ?? ''} ${p.storage_gb}GB`.trim() : '',
    };
  }
  return { ad: ad as unknown as AdDetail, market, history: (history ?? []) as { seen_at: string; price_lkr: number | null }[] };
}

export async function fetchDistricts() {
  const { data, error } = await supabase.from('location_options').select('district,ads,deals').eq('level', 'district');
  if (error) throw new Error(error.message);
  return ((data ?? []) as { district: string; ads: number; deals: number }[]).sort((a, b) => b.deals - a.deals || b.ads - a.ads);
}

export async function fetchBrands() {
  const { data, error } = await supabase.from('deal_brands').select('brand,brand_label,deals');
  if (error) throw new Error(error.message);
  return (data ?? []) as { brand: string; brand_label: string | null; deals: number }[];
}

/** A level: at least minPct below market and (deal levels) at least minRs rupees below it. */
export interface Tier { name: string; minPct: number; minRs?: number }
export interface AppSettings {
  deal_tiers: Tier[];
  /** graphics cards: same idea, smaller rupee minimums (cards cost less than phones) */
  gpu_deal_tiers: Tier[];
  suspicious_cutoff_pct: number;
  damaged_tiers: Tier[];
  show_locked: boolean;
  /** lowest fault severity that sends a phone to Damaged; milder faults stay in Deals, tagged */
  damaged_min_severity: 'minor' | 'major' | 'critical';
  /** what deals are compared with: the lowest working price (cheap end of clean ads) or the typical price */
  price_basis: 'low' | 'typical';
  min_sample_size: number;
  poll_interval_minutes: number;
  scanning_paused: boolean;
  notification_prefs: Record<string, unknown> & NotificationPrefs;
  feed_defaults: Record<string, unknown> & { sort?: Sort; districts?: string[] };
}

export interface NotificationPrefs {
  enabled?: boolean;
  minTier?: string;
  districts?: string[];
  maxPrice?: number | null;
  priceDrops?: boolean;
  includeSuspicious?: boolean;
  includeDamaged?: boolean;
  /** graphics card deals too (off unless turned on) */
  includeGpus?: boolean;
  /** when alerts arrive: at once, bundled every 15 min / hour, or a daily roundup at 7 pm */
  timing?: 'instant' | '15m' | '1h' | 'daily';
}

/** Deals in the last 24 h that these alert settings would have sent (new ads only, like the server). */
export async function fetchAlertVolume(tiers: string[], districts: string[], maxPrice: number | null) {
  const since = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  let q: any = supabase.from('my_deals').select('id', { count: 'exact', head: true })
    .eq('feed', 'deals').in('tier', tiers).gt('first_seen_at', since(24)).gt('posted_at', since(48));
  if (districts.length) q = q.in('location_district', districts);
  if (maxPrice != null) q = q.lte('price_lkr', maxPrice);
  const { count, error } = await q;
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/** The signed-in account's own settings (alerts, feed defaults). */
export interface UserPrefs {
  notification_prefs: NotificationPrefs;
  feed_defaults: { sort?: Sort; districts?: string[] };
  /** this account's own levels; a missing key uses the app-wide default */
  deal_settings: Partial<DealSettings>;
}

/** What decides Deals / Suspicious / Damaged, per account (my_feed view, alerts). */
export type DealSettings = Pick<AppSettings, 'deal_tiers' | 'gpu_deal_tiers' | 'suspicious_cutoff_pct' | 'damaged_tiers' | 'damaged_min_severity' | 'show_locked' | 'price_basis'>;

export async function fetchMyPrefs() {
  const { data, error } = await supabase.rpc('my_prefs');
  if (error) throw new Error(error.message);
  return data as UserPrefs;
}

export async function saveMyPrefs(userId: string, patch: Partial<UserPrefs>) {
  const { error } = await supabase.from('user_prefs').update({ ...patch, updated_at: new Date().toISOString() }).eq('user_id', userId);
  if (error) throw new Error(error.message);
}

export async function fetchSettings() {
  const { data, error } = await supabase.from('app_settings').select('*').eq('id', 1).single();
  if (error) throw new Error(error.message);
  return data as AppSettings;
}

export async function saveSettings(patch: Partial<AppSettings>) {
  const { error } = await supabase.from('app_settings').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', 1);
  if (error) throw new Error(error.message);
}

export interface Health {
  last_poll_ok_at: string | null;
  polls_24h: number;
  failed_polls_24h: number;
  new_ads_24h: number;
  active_ads: number;
  deals: number;
  ad_pages_queued: number;
  backfill_status: string | null;
  scanning_paused: boolean;
}

/** When the last ikman check finished ("updated x ago"). Reads only that column: the whole
 *  scraper_health view counts the ads table several ways and takes seconds. */
export async function fetchLastCheck() {
  const { data, error } = await supabase.from('scraper_health').select('last_poll_ok_at').single();
  if (error) throw new Error(error.message);
  return (data as { last_poll_ok_at: string | null }).last_poll_ok_at;
}

export async function fetchHealth() {
  const { data, error } = await supabase.from('scraper_health').select('*').single();
  if (error) throw new Error(error.message);
  return data as Health;
}

export type SellerContact =
  | { kind: 'ok'; numbers: { number: string; verified: boolean }[] }
  | { kind: 'gone' | 'limit' | 'error' };

/** Seller's numbers, read live from the ikman ad by the seller-contact function; never stored. */
export async function fetchSellerContact(id: string): Promise<SellerContact> {
  const { data, error } = await supabase.functions.invoke('seller-contact', { body: { id } });
  if (error) {
    const status = (error as { context?: { status?: number } }).context?.status;
    return { kind: status === 410 ? 'gone' : status === 429 ? 'limit' : 'error' };
  }
  return { kind: 'ok', numbers: (data as { numbers?: { number: string; verified: boolean }[] })?.numbers ?? [] };
}

// ---- Shops tab: brand-new prices from shop websites ----------------------------------------

export type ShopCategory = 'phone' | 'tablet' | 'watch' | 'audio' | 'camera' | 'laptop' | 'gaming';

export interface CatalogItem {
  key: string; category: ShopCategory; brand: string | null; title: string; image: string | null; storage_gb: number | null;
  min_price: number | null; max_price: number | null; cheapest_shop: string | null; shops_in_stock: number; shops: number;
}

export interface ShopOffer {
  key: string; shop_id: string; shop_name: string; website: string; phone: string | null; whatsapp: string | null;
  price_lkr: number; in_stock: boolean; url: string; note: string | null; title: string | null; image: string | null;
  price_changed_at: string; seen_at: string; ext_id: string;
}

/** Products in a category, cheapest first. multiOnly: only ones at least two shops have in stock. */
export async function fetchCatalog(category: ShopCategory | null, q: string, multiOnly: boolean, sort: 'cheapest' | 'gap' | 'shops') {
  let query = supabase.from('shop_catalog').select('*').gt('shops_in_stock', multiOnly ? 1 : 0);
  if (category) query = query.eq('category', category);
  for (const w of q.trim().split(/\s+/).filter(Boolean).slice(0, 5)) query = query.ilike('title', `%${w.replace(/[%_,()]/g, '')}%`);
  query = sort === 'shops' ? query.order('shops_in_stock', { ascending: false }).order('min_price')
    : query.order('min_price', { ascending: true });
  const { data, error } = await query.limit(400);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as CatalogItem[];
  // biggest difference between shops first
  if (sort === 'gap') rows.sort((a, b) => gap(b) - gap(a));
  return rows;
}
const gap = (c: CatalogItem) => (c.min_price && c.max_price ? (c.max_price - c.min_price) / c.min_price : 0);

/** How many comparable products each category has (categories with too few are hidden). */
export async function fetchCategoryCounts() {
  const { data, error } = await supabase.from('shop_catalog').select('category').gt('shops_in_stock', 1);
  if (error) throw new Error(error.message);
  const out: Partial<Record<ShopCategory, number>> = {};
  for (const r of (data ?? []) as { category: ShopCategory }[]) out[r.category] = (out[r.category] ?? 0) + 1;
  return out;
}

export async function fetchShopProduct(key: string) {
  const [{ data: item, error }, { data: offers }] = await Promise.all([
    supabase.from('shop_catalog').select('*').eq('key', key).maybeSingle(),
    supabase.from('shop_offers').select('*').eq('key', key).order('in_stock', { ascending: false }).order('price_lkr'),
  ]);
  if (error) throw new Error(error.message);
  return { item: item as CatalogItem | null, offers: (offers ?? []) as ShopOffer[] };
}

/** Brand-new price of the same phone in shops, for a used ad (same ikman model + storage). */
export async function fetchNewPrice(brand: string | null, model: string | null, storage: number | null) {
  if (!brand || !model || !storage) return null;
  // shops that state RAM have their own key per RAM size ("…/256/8r"): take the cheapest of them all
  const k = `phone:${brand}/${model}/${storage}`;
  const { data } = await supabase.from('shop_catalog').select('*').or(`key.eq.${k},key.like.${k}/%`)
    .gt('shops_in_stock', 0).order('min_price').limit(1);
  return ((data ?? [])[0] as CatalogItem | undefined) ?? null;
}

export interface ShopStatus { id: string; name: string; enabled: boolean; last_read_at: string | null; last_error: string | null; item_count: number; compared_count: number; cursor: string | null }
export async function fetchShopStatus() {
  const { data, error } = await supabase.from('shops').select('id,name,enabled,last_read_at,last_error,item_count,compared_count,cursor').order('name');
  if (error) throw new Error(error.message);
  return (data ?? []) as ShopStatus[];
}

// ---- price watches on shop products ----------------------------------------------------------

export interface ShopWatch { key: string; target_price: number | null; base_price: number | null; created_at: string; item: CatalogItem | null }

/** Watch a product: alert on a new lowest price (only at or below target, when given). */
export async function watchProduct(key: string, target: number | null) {
  const { error } = await supabase.rpc('watch_product', { p_key: key, p_target: target });
  if (error) throw new Error(error.message);
}

export async function unwatchProduct(key: string) {
  const { error } = await supabase.from('shop_watches').delete().eq('key', key);
  if (error) throw new Error(error.message);
}

export async function fetchWatches(): Promise<ShopWatch[]> {
  const { data, error } = await supabase.from('shop_watches').select('key,target_price,base_price,created_at').order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Omit<ShopWatch, 'item'>[];
  if (!rows.length) return [];
  const { data: items } = await supabase.from('shop_catalog').select('*').in('key', rows.map(r => r.key));
  const byKey = new Map(((items ?? []) as CatalogItem[]).map(i => [i.key, i]));
  return rows.map(r => ({ ...r, item: byKey.get(r.key) ?? null }));
}

/** For a shop phone: what used ones go for on ikman (same model + storage) and how many are listed now. */
export async function fetchUsedFor(key: string) {
  const m = key.match(/^phone:([^/]+)\/([^/]+)\/(\d+)/);
  if (!m) return null;
  const { data: p } = await supabase.from('products').select('id,brand_label,model_label,storage_gb')
    .eq('brand', m[1]).eq('model', m[2]).eq('storage_gb', Number(m[3])).eq('condition_class', 'used').maybeSingle();
  if (!p) return null;
  const [{ data: stats }, { count }] = await Promise.all([
    supabase.from('price_stats').select('median,low_price,sample_size').eq('product_id', p.id).maybeSingle(),
    supabase.from('listings').select('id', { count: 'exact', head: true }).eq('product_id', p.id).eq('status', 'active'),
  ]);
  return {
    label: `${p.brand_label ?? ''} ${p.model_label ?? ''} ${p.storage_gb}GB`.trim(),
    median: (stats?.median as number | null) ?? null, low: (stats?.low_price as number | null) ?? null,
    ads: count ?? 0,
  };
}

// ---- admin: fixing shop matches -------------------------------------------------------------

/** Products whose shop prices differ a lot: usually two different products matched together. */
export async function fetchShopReview() {
  const { data, error } = await supabase.from('shop_review').select('*').order('gap_pct', { ascending: false }).limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []) as (CatalogItem & { gap_pct: number })[];
}

/** This shop's offer isn't the product it was matched to. */
export async function adminSplitOffer(shopId: string, extId: string) {
  const { error } = await supabase.rpc('shop_admin_split', { p_shop: shopId, p_ext: extId });
  if (error) throw new Error(error.message);
}

/** Two products are the same: show everything under `into`. */
export async function adminMergeProducts(from: string, into: string) {
  const { error } = await supabase.rpc('shop_admin_merge', { p_from: from, p_into: into });
  if (error) throw new Error(error.message);
}
