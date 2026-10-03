// Shape parsed ikman data into the JSON rows the database ingest functions take
// (public.ingest_list_items / ingest_detail / ingest_taxonomy, see supabase/migrations).
// Pure functions so they run the same under Node (tests, CLI) and Deno (Edge Function).

import { classify } from './defects.ts';
import { type Identified, identifyDetail, type Taxonomy } from './identify.ts';
import { canonicalModelKey } from './normalize.ts';
import type { AdDetail, ListItem, ListPage, TaxonomyBrand } from './parse.ts';

interface ClassRow {
  is_defective: boolean;
  is_locked: boolean;
  is_replica: boolean;
  is_not_phone: boolean;
  defect_severity: string | null;
  defect_reasons: string[];
  soft_notes: string[];
}

interface IdentityRow {
  brand: string | null;
  brand_label: string | null;
  model: string | null;
  model_label: string | null;
  model_source: string | null;
  storage_gb: number | null;
  ram_gb: number | null;
  condition: string;
}

export interface ListRow extends IdentityRow, ClassRow {
  id: string;
  slug: string;
  url: string;
  title: string;
  price_lkr: number | null;
  price_raw: string;
  location_city: string | null;
  location_district: string | null;
  is_member: boolean;
  is_auth_dealer: boolean;
  is_verified: boolean;
  is_featured: boolean;
  is_top_ad: boolean;
  shop_name: string | null;
  ad_type: string;
  details: string;
  image_base: string | null;
  image_ids: string[];
}

export interface DetailRow extends IdentityRow, ClassRow {
  id: string;
  title: string;
  description: string;
  price_lkr: number | null;
  price_raw: string;
  attrs: Record<string, string>;
  posted_at: string | null;
  deactivates_at: string | null;
  view_count: number | null;
  location_city: string | null;
  location_district: string | null;
  is_member: boolean;
  is_auth_dealer: boolean;
  is_verified: boolean;
  ad_type: string;
}

export interface TaxonomyRow { brand: string; brand_label: string; ikman_key: string; model: string; model_label: string; ad_count: number }

function identityRow(id: Identified): IdentityRow {
  return {
    brand: id.brand, brand_label: id.brandLabel, model: id.model, model_label: id.modelLabel,
    model_source: id.modelSource, storage_gb: id.storageGb, ram_gb: id.ramGb, condition: id.condition,
  };
}

function classRow(title: string, description: string, adType: string): ClassRow {
  const c = classify(title, description);
  return {
    is_defective: c.defective,
    is_locked: c.locked,
    is_replica: c.replica,
    is_not_phone: c.notPhone || adType !== 'for_sale', // "to_buy" = wanted ad
    defect_severity: c.severity,
    defect_reasons: c.reasons,
    soft_notes: c.softNotes,
  };
}

/** List-page ad -> row. List pages have no description, so only the title is classified. */
export function listRow(it: ListItem, tax: Taxonomy): ListRow {
  return {
    id: it.id,
    slug: it.slug,
    url: it.url,
    title: it.title,
    price_lkr: it.priceLkr,
    price_raw: it.priceRaw,
    // List pages name only the district for most ads; the town comes from the ad page.
    location_city: it.location && it.location !== it.locationDistrict ? it.location : null,
    location_district: it.locationDistrict,
    is_member: it.isMember,
    is_auth_dealer: it.isAuthDealer,
    is_verified: it.isVerified,
    is_featured: it.isFeatured,
    is_top_ad: it.isTopAd,
    shop_name: it.shopName,
    ad_type: it.adType,
    details: it.details,
    image_base: it.imageBase,
    image_ids: it.imageIds,
    ...identityRow(tax.identifyListItem(it)),
    ...classRow(it.title, '', it.adType),
  };
}

/** Unique ads of a page (pinned top ads repeat across pages and may belong to other slices). */
export function pageRows(page: ListPage, tax: Taxonomy): ListRow[] {
  const seen = new Set<string>();
  const rows: ListRow[] = [];
  for (const it of [...page.ads, ...page.topAds]) {
    if (seen.has(it.id)) continue;
    seen.add(it.id);
    rows.push(listRow(it, tax));
  }
  return rows;
}

/** Ad page -> row. Seller name / phone are not part of AdDetail, so they can't leak here. */
export function detailRow(ad: AdDetail): DetailRow {
  return {
    id: ad.id,
    title: ad.title,
    description: ad.description,
    price_lkr: ad.priceLkr,
    price_raw: ad.priceRaw,
    attrs: ad.properties,
    posted_at: ad.postedAt,
    deactivates_at: ad.deactivatesAt,
    view_count: ad.views,
    location_city: ad.locationCity,
    location_district: ad.locationDistrict,
    is_member: ad.isMember,
    is_auth_dealer: ad.isAuthDealer,
    is_verified: ad.isVerified,
    ad_type: ad.adType,
    ...identityRow(identifyDetail(ad)),
    ...classRow(ad.title, ad.description, ad.adType),
  };
}

/** Brand -> model taxonomy rows from a page's brand filter (brand pages list their models). */
export function taxonomyRows(page: ListPage): TaxonomyRow[] {
  const rows: TaxonomyRow[] = [];
  for (const b of page.brands) {
    for (const m of b.models) {
      rows.push({
        brand: b.key, brand_label: b.label, ikman_key: m.key,
        model: canonicalModelKey(b.key, m.key), model_label: m.label, ad_count: m.count,
      });
    }
  }
  return rows;
}

/** Inverse of taxonomyRows: DB rows -> brands for the Taxonomy matcher. */
export function brandsFromRows(rows: TaxonomyRow[]): TaxonomyBrand[] {
  const byBrand = new Map<string, TaxonomyBrand>();
  for (const r of rows) {
    let b = byBrand.get(r.brand);
    if (!b) byBrand.set(r.brand, (b = { key: r.brand, label: r.brand_label, count: 0, models: [] }));
    b.models.push({ key: r.ikman_key, label: r.model_label, count: r.ad_count });
    b.count += r.ad_count;
  }
  return [...byBrand.values()];
}

/**
 * Brands for matching one page: every brand the page lists (all pages list all brands,
 * but only brand pages carry models), with models from the stored taxonomy plus the page.
 */
export function mergeBrands(stored: TaxonomyRow[], page: ListPage): TaxonomyBrand[] {
  const out = new Map(brandsFromRows(stored).map(b => [b.key, b]));
  for (const b of page.brands) {
    const have = out.get(b.key);
    if (!have) { out.set(b.key, { ...b, models: [...b.models] }); continue; }
    const keys = new Set(have.models.map(m => m.key));
    for (const m of b.models) if (!keys.has(m.key)) have.models.push(m);
  }
  return [...out.values()];
}
