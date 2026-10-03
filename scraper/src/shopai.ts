// AI help for matching shop products across shops. The rules in shops.ts handle most names;
// names they can't place (and every non-phone device, whose naming varies most between shops)
// are sent to Gemini once, in batches, for a canonical product identity. The answer is stored
// per name, so each name costs one request share, ever. Pure functions; the Edge Function
// `shop-match` does the I/O.

import type { Taxonomy } from './identify.ts';
import type { ShopCategory } from './shops.ts';

export interface AiName { id: string; name: string; attrs: string }

export interface AiProduct {
  id: string;
  device: boolean;            // false: accessory, part, service, bundle of several things
  category: ShopCategory | null;
  brand: string | null;       // lowercase brand: "apple", "samsung", "jbl"
  model: string | null;       // official model name without brand/colour/storage: "Galaxy Buds3 Pro"
  storage_gb: number | null;
  ram_gb: number | null;
  variant: string | null;     // what makes it a different product at the same model: "47mm", "Cellular", "Fly More Combo"
}

export const SHOP_AI_PROMPT = `You identify brand-new products from Sri Lankan electronics shop listings so the same product can be matched across shops.
For each listing (name plus the shop's option text) return:
- device: true for a phone, tablet, smartwatch/band, earbuds/headphones/speaker, camera/drone/gimbal, laptop/desktop, game console/VR headset. false for accessories (cases, glass, chargers, cables, straps), spare parts, services, gift cards and bundles of several unrelated items.
- category: phone | tablet | watch | audio | camera | laptop | gaming (null when device is false).
- brand: lowercase manufacturer ("apple", "samsung", "xiaomi" also for Redmi/POCO, "anker" also for Soundcore, "nothing" also for CMF).
- model: the official model name only, as the manufacturer writes it, without brand, colour, storage, RAM, network or warranty words. Examples: "iPhone 16 Pro Max", "Galaxy S25 Ultra", "Redmi Note 15 Pro+", "Galaxy Buds3 Pro", "Soundcore Space One Pro", "WH-1000XM5", "Osmo Pocket 3", "Watch Ultra 2", "PlayStation 5 Slim".
- storage_gb and ram_gb when stated (1TB = 1024), else null.
- variant: what makes it a different product with a different price at the same model, else null. Use short standard words: watch case size "47mm"; "Cellular" vs "WiFi" for tablets/watches; edition "Digital Edition"; bundle "Fly More Combo", "Creator Combo". Never colour.
Do not guess: if the name doesn't say it, use null. Return one result per listing, same ids.`;

export const SHOP_AI_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          device: { type: 'boolean' },
          category: { type: ['string', 'null'], enum: ['phone', 'tablet', 'watch', 'audio', 'camera', 'laptop', 'gaming', null] },
          brand: { type: ['string', 'null'] },
          model: { type: ['string', 'null'] },
          storage_gb: { type: ['integer', 'null'] },
          ram_gb: { type: ['integer', 'null'] },
          variant: { type: ['string', 'null'] },
        },
        required: ['id', 'device', 'category', 'brand', 'model', 'storage_gb', 'ram_gb', 'variant'],
      },
    },
  },
  required: ['results'],
} as const;

export function shopAiRequest(names: AiName[]) {
  return {
    systemInstruction: { parts: [{ text: SHOP_AI_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: names.map(n => `### id: ${n.id}\nname: ${n.name}${n.attrs ? `\noptions: ${n.attrs}` : ''}`).join('\n\n') }] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json', responseJsonSchema: SHOP_AI_SCHEMA },
  };
}

const CATS = new Set(['phone', 'tablet', 'watch', 'audio', 'camera', 'laptop', 'gaming']);
const STORAGE = new Set([16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192]);
const str = (v: unknown, max = 60) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** Model reply -> results for the asked ids only; junk dropped. */
export function parseShopAi(text: string, ids: string[]): AiProduct[] {
  const json = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));
  const list: unknown[] = Array.isArray(json) ? json : Array.isArray(json?.results) ? json.results : [];
  const want = new Set(ids);
  const out = new Map<string, AiProduct>();
  for (const item of list) {
    const v = item as Record<string, unknown>;
    const id = String(v?.id ?? '');
    if (!want.has(id) || out.has(id)) continue;
    const device = v.device === true;
    const storage = Number(v.storage_gb);
    const ram = Number(v.ram_gb);
    out.set(id, {
      id, device,
      category: device && CATS.has(String(v.category)) ? (v.category as ShopCategory) : null,
      brand: str(v.brand, 30)?.toLowerCase() ?? null,
      model: str(v.model),
      storage_gb: STORAGE.has(storage) ? storage : null,
      ram_gb: ram > 0 && ram <= 32 ? ram : null,
      variant: str(v.variant, 30),
    });
  }
  return [...out.values()];
}

/** "Galaxy Buds 3 Pro" / "Galaxy Buds3 Pro" -> "galaxy-buds3-pro" */
export function modelSlug(model: string): string {
  return model.toLowerCase()
    .replace(/\+/g, ' plus ')
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/\b([a-z]+)\s+(\d+[a-z]?)\b/g, '$1$2')
    .trim().replace(/\s+/g, '-');
}

/**
 * Matching key from the AI identity, in the same shape as the rule-based keys (shops.ts), so
 * both meet in one catalog. Phones go through ikman's model list, like the rules do.
 */
export function aiKey(p: AiProduct, tax: Taxonomy): string | null {
  if (!p.device || !p.category || !p.brand || !p.model) return null;
  const ram = p.ram_gb ? `/${p.ram_gb}r` : '';
  if (p.category === 'phone') {
    if (!p.storage_gb) return null;
    const id = tax.identifyTitle(`${p.brand} ${p.model}`);
    if (!id.brand || !id.model) return null;
    return `phone:${id.brand}/${id.model}/${p.storage_gb}${ram}`;
  }
  const needsStorage = p.category === 'tablet' || p.category === 'laptop';
  if (needsStorage && !p.storage_gb) return null;
  const variant = p.variant ? `-${modelSlug(p.variant)}` : '';
  return `${p.category}:${p.brand}/${modelSlug(p.model)}${variant}${needsStorage ? `/${p.storage_gb}` : ''}${p.category === 'tablet' ? ram : ''}`;
}

/** Display title for an AI-identified product. */
export function aiTitle(p: AiProduct): string | null {
  if (!p.brand || !p.model) return null;
  const brand = p.brand.length <= 3 ? p.brand.toUpperCase() : p.brand[0].toUpperCase() + p.brand.slice(1);
  const size = p.storage_gb ? ` ${p.ram_gb ? `${p.ram_gb}/` : ''}${p.storage_gb >= 1024 ? `${p.storage_gb / 1024}TB` : `${p.storage_gb}GB`}` : '';
  return `${brand} ${p.model}${p.variant ? ` ${p.variant}` : ''}${size}`;
}
