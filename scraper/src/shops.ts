// Brand-new prices from shop websites (Shops tab). Pure functions: feed parsing, category,
// matching key. The Edge Function `shop-prices` does the fetching and storing.
//
// Matching: phones use the same ikman model list as the used-phone side, so a shop's
// "Apple iPhone 16 128GB" and an ikman "Apple iPhone 16 128GB (Used)" share brand/model/storage.
// Other products match on brand + model words. Anything unclear is left unmatched (no key).

import { type Taxonomy, titleModelLabel } from './identify.ts';
import { parseMemory } from './normalize.ts';

export type ShopCategory = 'phone' | 'tablet' | 'watch' | 'audio' | 'camera' | 'laptop' | 'gaming';

export interface RawShopItem {
  extId: string;
  name: string;        // product name (variation names usually repeat the parent's)
  attrs: string;       // variation options as text: "Memory: 256GB, Color: Blue, Warranty: 1 Year"
  url: string;
  image: string | null;
  price: number;       // LKR
  inStock: boolean;
}

export interface ShopRow {
  ext_id: string;
  name: string;
  attrs: string;
  url: string;
  image: string | null;
  price_lkr: number;
  in_stock: boolean;
  category: ShopCategory | null;
  brand: string | null;
  title: string | null;      // display name of the matched product, e.g. "iPhone 16 128GB"
  storage_gb: number | null;
  note: string | null;       // "eSIM · 1 yr warranty"
  key: string | null;        // matching key; null = not compared
}

// ---- feeds -------------------------------------------------------------------------------

const decode = (s: string) => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** WooCommerce Store API page (/wp-json/wc/store/v1/products?type=simple|variation). */
export function parseWoo(json: unknown): RawShopItem[] {
  if (!Array.isArray(json)) return [];
  const out: RawShopItem[] = [];
  for (const p of json as Record<string, any>[]) {
    if (p.type === 'variable') continue; // its variations are read separately
    const mu = Number(p.prices?.currency_minor_unit ?? 0);
    const price = Number(p.prices?.price) / 10 ** mu;
    if (!(price > 0)) continue;
    const attrs = Array.isArray(p.variation)
      ? p.variation.map((a: { attribute?: string; value?: string }) => `${a.attribute}: ${a.value}`).join(', ')
      : typeof p.variation === 'string' ? p.variation : '';
    out.push({
      extId: String(p.id), name: decode(String(p.name ?? '')).trim(), attrs: decode(attrs),
      url: String(p.permalink ?? ''), image: p.images?.[0]?.src ?? null, price, inStock: !!p.is_in_stock,
    });
  }
  return out;
}

/** Shopify /products.json page: one item per variant. */
export function parseShopify(json: unknown, base: string): RawShopItem[] {
  const products = (json as { products?: Record<string, any>[] })?.products ?? [];
  const out: RawShopItem[] = [];
  for (const p of products) {
    for (const v of p.variants ?? []) {
      const price = Number(v.price);
      if (!(price > 0)) continue;
      const opts = (p.options ?? []).map((o: { name: string }, i: number) => [o.name, v[`option${i + 1}`]])
        .filter(([, val]: string[]) => val && val !== 'Default Title').map(([k, val]: string[]) => `${k}: ${val}`).join(', ');
      out.push({
        extId: String(v.id), name: decode(String(p.title ?? '')).trim(), attrs: opts,
        url: `${base}/products/${p.handle}?variant=${v.id}`,
        image: (p.images ?? []).find((im: { variant_ids?: number[] }) => im.variant_ids?.includes(v.id))?.src ?? p.images?.[0]?.src ?? null,
        price, inStock: !!v.available,
      });
    }
  }
  return out;
}

// ---- category ----------------------------------------------------------------------------

/** Not a device, or not brand new: never compared. */
const SKIP = /\b(case|cover|tempered|glass|protector|guard|cable|charger|charging|adapter|strap|band for|lens|holder|stand|mount|skin|pouch|stylus|pencil|wallet|film|hub|dongle|tripod|ring light|memory card|sd card|sleeve|bag|backpack|grip|cleaning|replacement|power ?bank|car |mouse|keyboard|bumper|folio|magsafe|clip|sticker|refurbished|renewed|used|pre-?owned|open box|box only|dummy|display unit|demo|parts?)\b/i;

const CATS: [ShopCategory, RegExp][] = [
  ['tablet', /\b(ipad|galaxy tab|tab s\d|tab a\d|matepad|redmi pad|xiaomi pad|poco pad|honor pad|lenovo tab|oneplus pad)(?![a-z])/i],
  ['laptop', /\b(macbook|laptop|notebook|thinkpad|vivobook|ideapad|zenbook|chromebook|surface laptop|imac|mac mini|mac studio)(?![a-z])/i],
  ['watch', /\b(watch|smart ?band|mi band|galaxy fit\s?\d*|galaxy ring)(?![a-z])/i],
  ['audio', /\b(airpods|buds|earbuds|earphones?|headphones?|headset|speaker|soundbar|earpods|wh-1000|wf-1000|beats|marshall|jbl)(?![a-z])/i],
  ['gaming', /\b(playstation|ps5|ps4|xbox|nintendo|switch 2|steam deck|dualsense|rog ally|legion go|meta quest|oculus)(?![a-z])/i],
  ['camera', /\b(dji|gopro|insta360|osmo|camera|drone)(?![a-z])/i],
  ['phone', /\b(iphone|galaxy [szamf]\d|galaxy z|redmi|poco|xiaomi \d|pixel \d|oneplus|vivo|oppo|realme|honor|infinix|tecno|nothing phone|motorola|moto [geg]\d|huawei|nokia|zte|itel)(?![a-z])/i],
];

export function shopCategory(name: string): ShopCategory | null {
  if (SKIP.test(name)) return null;
  return CATS.find(([, re]) => re.test(name))?.[0] ?? null;
}

// ---- matching ----------------------------------------------------------------------------

const BRANDS = ['apple', 'samsung', 'xiaomi', 'redmi', 'poco', 'anker', 'google', 'oneplus', 'nothing', 'cmf', 'huawei', 'honor', 'oppo', 'vivo',
  'realme', 'infinix', 'tecno', 'motorola', 'nokia', 'sony', 'jbl', 'marshall', 'beats', 'bose', 'anker', 'soundcore', 'haylou',
  'qcy', 'dji', 'gopro', 'insta360', 'nintendo', 'microsoft', 'meta', 'lenovo', 'asus', 'hp', 'dell', 'acer', 'msi', 'amazfit',
  'garmin', 'fitbit', 'baseus', 'ugreen', 'edifier', 'sennheiser', 'harman', 'lg', 'tcl'];

const IMPLIED: [RegExp, string][] = [
  [/\b(iphone|ipad|airpods|macbook|imac|apple watch|earpods)\b/i, 'apple'], [/\bgalaxy\b/i, 'samsung'],
  [/\bpixel\b/i, 'google'], [/\b(playstation|ps5|dualsense)\b/i, 'sony'], [/\b(osmo|mavic|avata)\b/i, 'dji'],
  [/\b(quest|oculus)\b/i, 'meta'], [/\bxbox\b/i, 'microsoft'],
];

/** Words that don't identify a product: colours, network, sales talk, warranty, region. */
const NOISE = /\b(brand ?new|new|official|genuine|original|authentic|with|warranty|years?|yrs?|months?|apple ?care|company|agent|local|e-?sim|dual[- ]sim|single[- ]sim|physical[- ]sim|nano[- ]sim|5g|4g|lte|wi-?fi|cellular|gps|international|global|version|price|in|sri ?lanka|smartphone|mobile|phone|unlocked|chinese|japan|usa|us|uk|ksa|uae|hk|india|edition|model|colou?rs?|black|white|blue|green|red|pink|purple|yellow|gold|silver|gr[ae]y|titanium|natural|desert|midnight|starlight|graphite|mint|lavender|cream|violet|orange|teal|ultramarine|cosmic|sage|mist|sky|deep|jet|rose|light|dark|glacier|burgundy|and|the|for|by|pvt|ltd|wireless|bluetooth|true|tws|smart ?watch|smartwatch|earbuds|headphones?|over[- ]ear|in[- ]ear|on[- ]ear|noise|cancell?ing|anc|the|of|ram|earphones?|free|gift|delivery)\b/gi;

const isNoise = (w: string) => new RegExp(`^(?:${NOISE.source.slice(3, -3)})$`, 'i').test(w);

/** Sub-brands sold under a parent brand; the sub-brand word stays in the model words. */
const PARENT: Record<string, string> = { redmi: 'xiaomi', poco: 'xiaomi', soundcore: 'anker', cmf: 'nothing' };

export function brandOf(name: string): string | null {
  const n = name.toLowerCase();
  for (const [re, b] of IMPLIED) if (re.test(n)) return b;
  const first = BRANDS.find(b => new RegExp(`\\b${b}\\b`).test(n));
  return first ? PARENT[first] ?? first : null;
}

/** "Galaxy Buds 3 Pro" and "Galaxy Buds3 Pro" -> "galaxy buds3 pro". */
function modelWords(name: string, brand: string | null, cat: ShopCategory): string[] {
  const cellular = cat === 'tablet' && /\b(5g|4g|lte|cellular)\b/i.test(name);
  let s = name.toLowerCase()
    .replace(/\b(active|adaptive|hybrid)\s+noise\s+cancell?(ing|ation)\b/g, ' ')
    .replace(/\bspace\s+(gr[ae]y|black)\b/g, ' ')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[–—|,+/]/g, ' ')
    .replace(/\b\d+\s?(gb|tb)\b/g, ' ')                      // storage handled separately
    .replace(NOISE, ' ')
    .replace(/[^a-z0-9 .]/g, ' ')
    .replace(/(^|\s)\.|\.(\s|$)/g, ' ');
  if (brand) s = s.replace(new RegExp(`\\b${brand}\\b`, 'g'), ' ');
  s = s.replace(/\b([a-z]+)\s+(\d+[a-z]?)\b/g, '$1$2');       // "buds 3" -> "buds3", "watch 9" -> "watch9"
  const words = s.split(/\s+/).filter(Boolean);
  return cellular ? [...words, 'cellular'] : words;
}

const warrantyNote = (t: string): string | null => {
  const m = t.match(/(\d+)\s*(year|yr|month)s?/i);
  if (/apple\s?care/i.test(t)) return 'AppleCare warranty';
  if (m) return `${m[1]} ${/month/i.test(m[2]) ? 'month' : 'yr'} warranty`;
  if (/warranty/i.test(t)) return 'warranty';
  return null;
};

const VALID_RAM = [2, 3, 4, 6, 8, 10, 12, 16, 18, 24];

/** RAM in GB from the options ("Ram: 8GB") or the name ("8GB RAM", "8GB | 256GB", "8/256GB"). */
export function ramOf(name: string, attrs: string): number | null {
  const r = attrs.match(/\bram\s*:\s*(\d{1,2})\s*gb/i)?.[1] ?? name.match(/\b(\d{1,2})\s*gb\s*ram\b/i)?.[1]
    ?? name.match(/\b(\d{1,2})\s*(?:gb)?\s*[|/+]\s*\d{2,4}\s*(?:gb|tb)\b/i)?.[1];
  return r && VALID_RAM.includes(Number(r)) ? Number(r) : null;
}

export function shopNote(name: string, attrs: string): string | null {
  const t = `${name} ${attrs}`;
  const notes: string[] = [];
  const ram = ramOf(name, attrs);
  if (ram) notes.push(`${ram}GB RAM`);
  if (/\be-?sim\b/i.test(t) && !/physical/i.test(t)) notes.push('eSIM');
  else if (/dual[- ]?sim/i.test(t)) notes.push('Dual SIM');
  // the shop's own warranty wording, shortened ("1 Year Apple Care warranty")
  const w = attrs.match(/warranty\s*:\s*([^,]+)/i)?.[1]?.trim();
  if (w) notes.push(w.length > 48 ? `${w.slice(0, 46).trim()}…` : w);
  else { const wn = warrantyNote(name); if (wn) notes.push(wn); }
  return notes.length ? notes.join(' · ') : null;
}

/** Shop item -> row with category, matched product and key. */
export function shopRow(item: RawShopItem, tax: Taxonomy): ShopRow {
  const base: ShopRow = {
    ext_id: item.extId, name: item.name, attrs: item.attrs, url: item.url, image: item.image,
    price_lkr: Math.round(item.price), in_stock: item.inStock,
    category: null, brand: null, title: null, storage_gb: null, note: shopNote(item.name, item.attrs), key: null,
  };
  const cat = shopCategory(item.name);
  if (!cat) return base;
  base.category = cat;
  // storage: options first ("Memory: 256GB", "Storage: 1TB"), then the name
  const attrStorage = item.attrs.match(/(?:memory|storage|capacity|rom|size)\s*:\s*([0-9]+\s*(?:gb|tb))/i)?.[1];
  const storage = parseMemory(attrStorage ?? '').storageGb ?? parseMemory(item.name).storageGb;

  if (cat === 'phone') {
    const id = tax.identifyTitle(phoneName(item.name));
    if (!id.brand || !id.model || !storage || !id.modelSource) return { ...base, brand: id.brand };
    // ikman lists some lines only as a series ("nubia"); the shop name says which model ("nubia Air Pro")
    if (id.modelSource === 'taxonomy' && id.modelLabel && id.brandLabel && !/\d/.test(id.modelLabel)) {
      const full = titleModelLabel(phoneName(item.name), id.brandLabel, id.modelLabel.split(/\s+/).length + 2)
        ?.split(' ').reduce((acc: { words: string[]; stop: boolean }, w) => {
          // label words, then extra words up to the first colour / noise word ("iPhone Air Sky Blue")
          const stop = acc.stop || (acc.words.length >= id.modelLabel!.split(/\s+/).length && isNoise(w));
          return { words: stop ? acc.words : [...acc.words, w], stop };
        }, { words: [], stop: false }).words.join(' ');
      if (full && full.toLowerCase().startsWith(id.modelLabel.toLowerCase() + ' ')) {
        id.modelLabel = full;
        id.model = full.toLowerCase().replace(/\+/g, '-plus').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      }
    }
    // same model + storage with different RAM are different products (and prices)
    const ram = ramOf(item.name, item.attrs);
    return {
      ...base, brand: id.brand, storage_gb: storage,
      title: `${id.brandLabel} ${id.modelLabel} ${ram ? `${ram}/` : ''}${storage >= 1024 ? `${storage / 1024}TB` : `${storage}GB`}`,
      key: `phone:${id.brand}/${id.model}/${storage}${ram ? `/${ram}r` : ''}`,
    };
  }

  const brand = brandOf(item.name);
  if (brand === 'apple' && (cat === 'tablet' || cat === 'laptop')) {
    const apple = appleKey(item.name, item.attrs, storage);
    if (apple) return { ...base, brand, storage_gb: apple.storage, title: apple.title, key: apple.key };
  }
  const words = modelWords(item.name, brand, cat);
  if (!brand || !words.length) return { ...base, brand };
  const needsStorage = cat === 'tablet' || cat === 'laptop';
  if (needsStorage && !storage) return { ...base, brand };
  const label = cleanTitle(item.name);
  return {
    ...base, brand, storage_gb: needsStorage ? storage : null,
    title: needsStorage && storage && !/\d\s?(gb|tb)/i.test(label) ? `${label} ${storage >= 1024 ? `${storage / 1024}TB` : `${storage}GB`}` : label,
    key: `${cat}:${brand}/${words.join('-')}${needsStorage ? `/${storage}` : ''}${cat === 'tablet' && ramOf(item.name, item.attrs) ? `/${ramOf(item.name, item.attrs)}r` : ''}`,
  };
}

/** Shop naming -> ikman naming: "Fold8" -> "Fold 8", "Pro Plus" -> "Pro+", no shop boilerplate. */
export function phoneName(name: string): string {
  return name
    .replace(/\bprice in sri lanka\b/gi, ' ')
    .replace(/[()|]/g, ' ')
    .replace(/\b(\d{1,2})\s*gb\s*ram\b/gi, ' ')
    .replace(/\bpro\s*plus\b/gi, 'Pro+')
    .replace(/\b([a-z]{3,})(\d{1,2})\b/gi, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Display title: drop shop boilerplate, colour and warranty text. */
export function cleanTitle(name: string): string {
  return name
    .replace(/\bprice in sri lanka\b/gi, '')
    .replace(/\((?:[^)]*(?:warranty|colou?r|sim)[^)]*)\)/gi, '')
    .replace(/\s+with\s+.*warranty.*$/i, '')
    .replace(/\s+[-–|]\s+.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---- Apple tablets and laptops -------------------------------------------------------------
// Shops name the same iPad many ways ("iPad Air 7", "iPad Air M3", "iPad Air 2025 11″"), and
// generations differ in price, so the key is built from what identifies the model: line, screen
// size, chip (from the name, or from the generation / year), WiFi or Cellular, storage.

const IPAD_GEN: Record<string, Record<string, string>> = {
  ipad: { '9': 'a13', '10': 'a14', '11': 'a16' },
  'ipad-mini': { '6': 'a15', '7': 'a17-pro' },
  'ipad-air': { '4': 'a14', '5': 'm1', '6': 'm2', '7': 'm3', '8': 'm4' },
};
const IPAD_YEAR: Record<string, Record<string, string>> = {
  ipad: { '2021': 'a13', '2022': 'a14', '2025': 'a16' },
  'ipad-mini': { '2021': 'a15', '2024': 'a17-pro' },
  'ipad-air': { '2022': 'm1', '2024': 'm2', '2025': 'm3', '2026': 'm4' },
  'ipad-pro': { '2021': 'm1', '2022': 'm2', '2024': 'm4', '2025': 'm5' },
};

export interface AppleIdentity { key: string; title: string; storage: number }

export function appleKey(name: string, attrs: string, storage: number | null): AppleIdentity | null {
  const t = `${name} ${attrs}`.toLowerCase().replace(/[″”"]|-?inch(es)?\b/g, ' in ').replace(/\s+/g, ' ');
  const line = /\bipad\s*pro\b/.test(t) ? 'ipad-pro' : /\bipad\s*air\b/.test(t) ? 'ipad-air' : /\bipad\s*mini\b/.test(t) ? 'ipad-mini'
    : /\bipad\b/.test(t) ? 'ipad' : /\bmacbook\s*air\b/.test(t) ? 'macbook-air' : /\bmacbook\s*pro\b/.test(t) ? 'macbook-pro' : null;
  if (!line) return null;
  const tablet = line.startsWith('ipad');
  // MacBook names list RAM and storage side by side ("16GB 512GB"): storage is the big one
  if (!storage && !tablet) {
    const caps = [...t.matchAll(/\b(\d{1,4})\s*(gb|tb)\b/g)].map(m => Number(m[1]) * (m[2] === 'tb' ? 1024 : 1)).filter(n => n >= 128);
    storage = caps.length ? Math.max(...caps) : null;
  }
  if (!storage) return null;

  const m = t.match(/\b(m[1-5])(?:\s*(pro|max))?\b/);
  let chip = m ? (m[2] ? `${m[1]}-${m[2]}` : m[1]) : null;
  if (!chip && line === 'ipad-mini' && /\ba17\s*pro\b/.test(t)) chip = 'a17-pro';
  if (!chip) chip = t.match(/\b(a1[3-8])\b(?!\s*pro)/)?.[1] ?? null;
  if (!chip && tablet) {
    const gen = t.match(new RegExp(`\\b${line.replace('-', '\\s*')}\\s*(\\d{1,2})(?:th|st|nd|rd)?\\b(?!\\s*in)`))?.[1]
      ?? t.match(/\b(\d{1,2})(?:th|st|nd|rd)\s*gen/)?.[1];
    chip = (gen && IPAD_GEN[line]?.[gen]) ?? IPAD_YEAR[line]?.[t.match(/\b(202[0-9])\b/)?.[1] ?? ''] ?? null;
  }
  if (!chip) return null;

  // screen size, where the line comes in more than one
  let size = t.match(/\b(1[0-6](?:\.\d)?)\s*in\b/)?.[1] ?? t.match(/\b(?:ipad\s*(?:air|pro)|macbook\s*(?:air|pro))\s*(1[1-6])\b(?!\s*(?:th|gen))/)?.[1] ?? null;
  if (size === '10.9') size = '11';
  if (size === '12.9') size = '13';
  if (line === 'ipad-air' && !size && /^(a14|m1)$/.test(chip)) size = '11';
  if ((line === 'ipad-air' || line === 'ipad-pro' || line.startsWith('macbook')) && !size) return null;
  if (line === 'ipad' || line === 'ipad-mini') size = null;

  const cellular = tablet && /\b(cellular|5g|4g|lte)\b/.test(t);
  const ram = line.startsWith('macbook') ? ramOf(name, attrs) ?? Number(t.match(/\b(8|16|18|24|32|36|48|64)\s*gb\b(?=[^,]*\b\d{3,4}\s*(gb|tb)\b)/)?.[1] ?? 0) : 0;
  const words = { 'ipad-pro': 'iPad Pro', 'ipad-air': 'iPad Air', 'ipad-mini': 'iPad mini', ipad: 'iPad', 'macbook-air': 'MacBook Air', 'macbook-pro': 'MacBook Pro' }[line];
  const chipLabel = chip.toUpperCase().replace(/-PRO$/, ' Pro').replace(/-MAX$/, ' Max').replace(/-/g, ' ');
  const cap = storage >= 1024 ? `${storage / 1024}TB` : `${storage}GB`;
  return {
    key: `${tablet ? 'tablet' : 'laptop'}:apple/${line}${size ? `-${size}` : ''}-${chip}${tablet ? (cellular ? '-cellular' : '-wifi') : ''}/${storage}${ram ? `/${ram}r` : ''}`,
    title: `Apple ${words}${size ? ` ${size}″` : ''} ${chipLabel}${tablet ? (cellular ? ' Cellular' : ' WiFi') : ''} ${ram ? `${ram}/` : ''}${cap}`,
    storage,
  };
}
