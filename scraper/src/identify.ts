// Map an ad (list title or detail fields) onto a product key:
//   (brand, model, storage_gb, condition_class)
// ikman titles are auto-built as "Brand Model [Edition] (Condition)" from a dropdown
// taxonomy, so longest-prefix matching against that taxonomy is reliable.

import { type Condition, canonicalModelKey, conditionFromTitle, parseMemory, roughModelFromTitle, slugEdition } from './normalize.ts';
import type { AdDetail, ListItem, TaxonomyBrand } from './parse.ts';

export interface ProductKey {
  brand: string; // ikman brand key, e.g. "apple"
  model: string; // canonical model key, e.g. "iphone-13-pro"
  storageGb: number | null;
  condition: 'new' | 'used'; // refurbished is priced with used
}

export interface Identified {
  /** 'taxonomy' = ikman dropdown model; 'title' = derived from title text (seller picked "Other model") */
  modelSource: 'taxonomy' | 'title' | null;
  brand: string | null;
  brandLabel: string | null;
  model: string | null;
  modelLabel: string | null;
  storageGb: number | null;
  ramGb: number | null;
  condition: Condition;
}

interface Entry { prefix: string; brand: TaxonomyBrand; model: { key: string; label: string } | null }

export class Taxonomy {
  private entries: Entry[] = [];

  constructor(brands: TaxonomyBrand[]) {
    for (const b of brands) {
      // "Other model" is a catch-all, not a product
      const models = b.models.filter(m => !/^other/i.test(m.label) && !/(^|-)other-model$/.test(m.key));
      this.entries.push({ prefix: norm(b.label), brand: b, model: null });
      for (const m of models) {
        this.entries.push({ prefix: norm(`${b.label} ${m.label}`), brand: b, model: m });
        // some titles omit the brand ("iPhone 13 (Used)"); only trust distinctive labels
        if (/[a-z]/i.test(m.label) && m.label.length >= 6) {
          this.entries.push({ prefix: norm(m.label), brand: b, model: m });
        }
      }
    }
    this.entries.sort((a, b) => b.prefix.length - a.prefix.length);
  }

  get size(): number { return this.entries.length; }

  identifyTitle(title: string): Identified {
    const t = norm(title);
    const mem = parseMemory(title);
    const condition = conditionFromTitle(title);
    for (const e of this.entries) {
      if (t === e.prefix || t.startsWith(e.prefix + ' ')) {
        if (e.model) {
          const series = seriesModel(title, e.brand.label, e.model.label);
          if (series) {
            return {
              modelSource: 'title', brand: e.brand.key, brandLabel: e.brand.label,
              model: slugify(series), modelLabel: series,
              storageGb: mem.storageGb, ramGb: mem.ramGb, condition,
            };
          }
          return {
            modelSource: 'taxonomy', brand: e.brand.key, brandLabel: e.brand.label,
            model: canonicalModelKey(e.brand.key, e.model.key), modelLabel: e.model.label,
            storageGb: mem.storageGb, ramGb: mem.ramGb, condition,
          };
        }
        const label = titleModelLabel(title, e.brand.label);
        return {
          modelSource: label ? 'title' : null, brand: e.brand.key, brandLabel: e.brand.label,
          model: label ? slugify(label) : null, modelLabel: label,
          storageGb: mem.storageGb, ramGb: mem.ramGb, condition,
        };
      }
    }
    return { modelSource: null, brand: null, brandLabel: null, model: null, modelLabel: null, storageGb: mem.storageGb, ramGb: mem.ramGb, condition };
  }

  identifyListItem(item: ListItem): Identified {
    const id = this.identifyTitle(item.title);
    // Slugs often keep the edition the title dropped ("...-256gb-used-for-sale-...").
    if (id.storageGb === null) id.storageGb = parseMemory(slugEdition(item.slug)).storageGb;
    return id;
  }
}

export function identifyDetail(ad: AdDetail): Identified {
  const series = ad.modelKey && ad.brandLabel && ad.modelLabel ? seriesModel(ad.title, ad.brandLabel, ad.modelLabel) : null;
  if (series) {
    return {
      modelSource: 'title', brand: ad.brandKey, brandLabel: ad.brandLabel,
      model: slugify(series), modelLabel: series,
      storageGb: ad.storageGb, ramGb: ad.ramGb, condition: ad.condition,
    };
  }
  if (!ad.modelKey && ad.brandLabel) {
    const label = titleModelLabel(ad.title, ad.brandLabel);
    return {
      modelSource: label ? 'title' : null, brand: ad.brandKey, brandLabel: ad.brandLabel,
      model: label ? slugify(label) : null, modelLabel: label,
      storageGb: ad.storageGb, ramGb: ad.ramGb, condition: ad.condition,
    };
  }
  return {
    modelSource: ad.modelKey ? 'taxonomy' : null,
    brand: ad.brandKey, brandLabel: ad.brandLabel,
    model: ad.modelKey, modelLabel: ad.modelLabel,
    storageGb: ad.storageGb, ramGb: ad.ramGb, condition: ad.condition,
  };
}

export function productKey(id: Identified): ProductKey | null {
  if (!id.brand || !id.model || id.storageGb === null) return null;
  if (id.condition === 'unknown') return null;
  return { brand: id.brand, model: id.model, storageGb: id.storageGb, condition: id.condition === 'new' ? 'new' : 'used' };
}

export function productKeyString(k: ProductKey): string {
  return `${k.brand}/${k.model}/${k.storageGb}/${k.condition}`;
}

/**
 * ikman's dropdown has catch-all series entries ("nubia", "Reno", "Spark", "Galaxy Z Flip") that
 * lump generations together. When the matched label has no number and the title names a numbered
 * model in that series ("Oppo Reno 10 Pro 5G" -> "Reno 10 Pro"), return that model instead.
 */
export function seriesModel(title: string, brandLabel: string, modelLabel: string): string | null {
  if (/\d/.test(modelLabel)) return null;
  // the numbered part follows the series name: "Galaxy Z Flip" + "5"
  const label = titleModelLabel(title, brandLabel, modelLabel.split(/\s+/).length + 2);
  if (!label || !/\d/.test(label)) return null;
  return norm(label).startsWith(norm(modelLabel) + ' ') ? label : null;
}

/** "Oppo A18 5G 128GB Blue (Used)" -> "A18". Network tokens and trailing words after the model are dropped. */
export function titleModelLabel(title: string, brandLabel: string, maxWords = 3): string | null {
  const rough = roughModelFromTitle(title, brandLabel)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b[45]g\b/gi, ' ')
    .replace(/[|,].*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  // keep at most the first 3 words: "Zero 30", "Xperia 10 V", "Redmi Note 15 Pro"
  const all = rough.split(' ').filter(Boolean);
  let n = Math.min(maxWords, all.length);
  // ...but never cut a model before its number or edition: "Galaxy Z Fold 8 Ultra", "Redmi Note 15 Pro"
  if (n < all.length && !all.slice(0, n).some(w => /\d/.test(w)) && /^\d{1,3}[a-z]?$/i.test(all[n])) n++;
  while (n < all.length && n < maxWords + 2 && /\d/.test(all[n - 1] + (all[n - 2] ?? '')) && EDITION.test(all[n])) n++;
  const words = all.slice(0, n);
  return words.length ? words.join(' ') : null;
}

const EDITION = /^(pro|max|plus|ultra|fe|lite|mini|neo|edge|\+)$/i;

function slugify(s: string): string {
  return s.toLowerCase().replace(/\+/g, '-plus').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9+]+/g, ' ').trim();
}
