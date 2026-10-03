// Shops without a readable product feed: read their product pages instead, found through the
// sitemap. One generic reader for every such shop (no per-shop code):
//   1. schema.org data in the page (JSON-LD Product / ProductGroup with variants), which most
//      shops publish for Google;
//   2. WooCommerce product pages (variations in data-product_variations, or a simple product's
//      price block), for Woo shops that block the Store API;
//   3. Shopify product pages (the variant list every Shopify page carries), for Shopify shops
//      whose products.json is throttled.
// Output is the same RawShopItem the feed readers produce, so matching (shops.ts) is shared.

import type { RawShopItem } from './shops.ts';

export interface SitemapEntry { loc: string; lastmod: string | null }

const decode = (s: string) => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

/** A sitemap or sitemap index: child sitemaps and page URLs, with their last-changed dates. */
export function parseSitemap(xml: string): { sitemaps: SitemapEntry[]; urls: SitemapEntry[] } {
  const entries = (tag: string) => [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map(m => ({
    loc: decode((m[1].match(/<loc>\s*([^<]+?)\s*<\/loc>/)?.[1] ?? '').trim()),
    lastmod: m[1].match(/<lastmod>\s*([^<]+?)\s*<\/lastmod>/)?.[1] ?? null,
  })).filter(e => e.loc);
  return { sitemaps: entries('sitemap'), urls: entries('url') };
}

/** From a sitemap index, the child sitemaps that list products (all of them if none say so). */
export function productSitemaps(sitemaps: SitemapEntry[]): SitemapEntry[] {
  const products = sitemaps.filter(s => /product(?!_cat|_tag|_brand|-cat|-tag|-brand)/i.test(s.loc));
  return products.length ? products : sitemaps.filter(s => !/(post|page|category|tag|author|brand|cat)-?sitemap/i.test(s.loc));
}

// ---- 1. schema.org JSON-LD -----------------------------------------------------------------

type Node = Record<string, any>;

function jsonLdNodes(html: string): Node[] {
  const out: Node[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      const n = v as Node;
      if (n['@graph']) walk(n['@graph']);
      else out.push(n);
    }
  };
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(m[1].trim())); } catch { /* broken JSON-LD: ignore that block */ }
  }
  return out;
}

const isType = (n: Node, t: string) => [n['@type']].flat().some(x => typeof x === 'string' && x === t);

function offerPrice(o: Node | undefined): number | null {
  if (!o) return null;
  if (o.priceCurrency && o.priceCurrency !== 'LKR') return null;
  const spec = [o.priceSpecification].flat().find((s: Node | undefined) => s?.price != null);
  const p = Number(o.price ?? spec?.price ?? o.lowPrice);
  return p > 0 ? p : null;
}

const inStock = (o: Node | undefined) => !/OutOfStock|SoldOut|Discontinued/i.test(String(o?.availability ?? ''));
const imageOf = (n: Node): string | null => {
  const i = [n.image].flat()[0];
  return typeof i === 'string' ? i : i?.url ?? i?.contentUrl ?? null;
};

export function jsonLdItems(html: string, url: string): RawShopItem[] {
  const out: RawShopItem[] = [];
  const nodes = jsonLdNodes(html);
  const variantIds = new Set<string>();
  for (const g of nodes.filter(n => isType(n, 'ProductGroup') || (isType(n, 'Product') && Array.isArray(n.hasVariant)))) {
    const base = String(g.name ?? '').trim();
    for (const [i, v] of (g.hasVariant ?? []).entries()) {
      const offer = [v.offers].flat()[0];
      const price = offerPrice(offer);
      if (!price) continue;
      // a descriptive SKU ("iPhone 17 Pro 256GB Orange") says more than a colour-only name
      const sku = String(v.sku ?? '');
      const vname = String(v.name ?? base).trim();
      const name = /\s/.test(sku) && sku.length > vname.length ? sku : vname;
      // Variant options: schema.org properties, plus a descriptive SKU ("iPhone 17 Pro 256GB Orange")
      const opts = [['Color', v.color], ['Size', v.size], ['Variant', /\s/.test(String(v.sku ?? '')) ? v.sku : null]]
        .filter(([, val]) => val).map(([k, val]) => `${k}: ${val}`).join(', ');
      if (v['@id']) variantIds.add(v['@id']);
      // keyed by the product's own URL: category pages list the same variants as product pages
      out.push({ extId: `${offer?.url ?? g.url ?? url}#${v.sku ?? i}`, name: name.length >= base.length ? name : `${base} ${name}`, attrs: opts,
        url: offer?.url ?? url, image: imageOf(v) ?? imageOf(g), price, inStock: inStock(offer) });
    }
  }
  if (out.length) return out;
  for (const p of nodes.filter(n => isType(n, 'Product') && !variantIds.has(n['@id']))) {
    const offers = [p.offers].flat().filter(Boolean) as Node[];
    const name = String(p.name ?? '').trim();
    if (!name) continue;
    // several named offers = one item each; otherwise the product's (lowest) price
    const named = offers.filter(o => o.name || o.sku);
    if (named.length > 1) {
      named.forEach((o, i) => {
        const price = offerPrice(o);
        if (price) out.push({ extId: `${p.url ?? url}#${o.sku ?? i}`, name: `${name} ${o.name ?? ''}`.trim(), attrs: '', url, image: imageOf(p), price, inStock: inStock(o) });
      });
      continue;
    }
    const price = offerPrice(offers[0]);
    if (price) out.push({ extId: `${p.url ?? url}#${p.sku ?? 0}`, name, attrs: '', url, image: imageOf(p), price, inStock: inStock(offers[0]) });
  }
  return out;
}

// ---- 2. WooCommerce product page -----------------------------------------------------------

const human = (slug: string) => decode(slug).replace(/-/g, ' ').trim();

function money(s: string): number | null {
  const n = Number(decode(s).replace(/<[^>]*>/g, '').replace(/[^0-9.]/g, ''));
  return n > 0 ? n : null;
}

export function wooPageItems(html: string, url: string): RawShopItem[] {
  const h1 = html.match(/<h1[^>]*product_title[^>]*>([\s\S]*?)<\/h1>/i);
  if (!h1) return [];
  const name = decode(h1[1].replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
  const image = html.match(/property="og:image" content="([^"]+)"/)?.[1] ?? null;

  const vars = html.match(/data-product_variations="([^"]*)"/)?.[1];
  if (vars && vars !== 'false') {
    let list: Node[];
    try { list = JSON.parse(decode(vars)); } catch { return []; }
    // attribute keys -> the labels shown on the page ("attribute_pa_color" -> "Color")
    const labels = new Map([...html.matchAll(/<label for="([^"]+)">([^<]+)</g)].map(m => [m[1], decode(m[2]).trim()]));
    return list.filter(v => Number(v.display_price) > 0).map(v => ({
      extId: String(v.variation_id),
      name,
      attrs: Object.entries(v.attributes ?? {}).filter(([, val]) => val)
        .map(([k, val]) => {
          const key = k.replace(/^attribute_/, '');
          return `${labels.get(key) ?? human(key.replace(/^pa_/, ''))}: ${human(String(val))}`;
        }).join(', '),
      url, image: v.image?.src ?? image, price: Number(v.display_price), inStock: !!v.is_in_stock,
    }));
  }

  // simple product: the first price after the title (the header's mini cart comes before it)
  const after = html.slice(h1.index! + h1[0].length, h1.index! + h1[0].length + 6000);
  const at = after.search(/<(?:p|span|div)[^>]*class="[^"]*\bprice\b[^"]*"/i);
  const block = at >= 0 ? after.slice(at, at + 1500) : after;
  const amount = (block.match(/<ins[^>]*>[\s\S]*?woocommerce-Price-amount[^>]*>([\s\S]*?)<\/span>\s*<\/ins>/i)
    ?? block.match(/woocommerce-Price-amount[^>]*>([\s\S]*?)<\/bdi>/i))?.[1];
  const price = amount ? money(amount) : null;
  if (!price) return [];
  const stock = after.match(/class="stock ([a-z-]+)/)?.[1];
  const id = html.match(/name="add-to-cart" value="(\d+)"/)?.[1] ?? url;
  return [{ extId: id, name, attrs: '', url, image, price, inStock: stock !== 'out-of-stock' }];
}

// ---- 3. Shopify product page ---------------------------------------------------------------

/** The JSON object literal that starts at `from` (balanced braces, strings respected). */
function objectAt(text: string, from: number): unknown {
  let depth = 0, inStr = false, esc = false;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try { return JSON.parse(text.slice(from, i + 1)); } catch { return null; }
    }
  }
  return null;
}

export function shopifyPageItems(html: string, url: string): RawShopItem[] {
  const at = html.indexOf('var meta = {');
  if (at < 0) return [];
  const meta = objectAt(html, html.indexOf('{', at)) as { product?: { variants?: Node[] } } | null;
  const variants = meta?.product?.variants ?? [];
  if (!variants.length) return [];
  // stock per variant: themes publish it in a data-variants / product JSON script; else the JSON-LD
  const stock = new Map<string, boolean>();
  for (const m of html.matchAll(/<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    let j: unknown;
    try { j = JSON.parse(m[1]); } catch { continue; }
    const list = Array.isArray(j) ? j : (j as { variants?: unknown[] })?.variants;
    for (const v of (Array.isArray(list) ? list : []) as Node[]) if (v?.id != null && typeof v.available === 'boolean') stock.set(String(v.id), v.available);
  }
  const ld = jsonLdNodes(html).find(n => isType(n, 'Product'));
  const ldOffers = [ld?.offers].flat().filter(Boolean) as Node[];
  const allOut = ldOffers.length > 0 && ldOffers.every(o => !inStock(o));
  const image = html.match(/property="og:image" content="([^"]+)"/)?.[1] ?? null;
  return variants.filter(v => Number(v.price) > 0).map(v => ({
    extId: String(v.id),
    name: String(v.name ?? '').trim(),           // "iPhone 15 - Blue / 128GB / Gnext": options included
    attrs: '',
    url: `${url.split('?')[0]}?variant=${v.id}`,
    image,
    price: Number(v.price) / 100,                  // Shopify prices are in cents
    inStock: stock.get(String(v.id)) ?? !allOut,
  }));
}

/** Everything sellable on a product page; empty for pages that aren't products. */
export function productPageItems(html: string, url: string): RawShopItem[] {
  const shopify = shopifyPageItems(html, url);
  if (shopify.length) return shopify;
  const ld = jsonLdItems(html, url);
  return ld.length ? ld : wooPageItems(html, url);
}
