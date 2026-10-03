// Turn ikman initialData into our own listing shapes.
// Seller name / phone numbers (adDetail.contactCard) are deliberately never copied.

import { extractInitialData } from './extract.ts';
import {
  type Condition, canonicalModelKey, conditionFromKey, conditionFromTitle,
  parseGbValue, parseMemory, parsePrice, slugEdition,
} from './normalize.ts';

export const IKMAN = 'https://ikman.lk';

export interface ListItem {
  id: string;
  slug: string;
  url: string;
  title: string;
  priceLkr: number | null;
  priceRaw: string;
  location: string; // city name
  locationDistrict: string | null; // resolved from the page's location tree
  details: string; // attribute chips, e.g. "5000 mAh | 5G" (not trusted for identity)
  imageBase: string | null;
  imageIds: string[];
  isMember: boolean;
  isAuthDealer: boolean;
  isVerified: boolean;
  isFeatured: boolean;
  isTopAd: boolean;
  isUrgent: boolean;
  shopName: string | null; // business name of member shops (not a person)
  membershipLevel: string | null;
  adType: string; // for_sale / to_buy
  categoryId: number | null;
  postedAgo: string;
  bumpedAgo: string | null;
  condition: Condition;
}

export interface TaxonomyModel { key: string; label: string; count: number }
export interface TaxonomyBrand { key: string; label: string; count: number; models: TaxonomyModel[] }

export interface LocationNode { id: number; slug: string; name: string; count: number; children: string[] }

export interface ListPage {
  ok: boolean;
  error?: string;
  total: number;
  pageSize: number;
  activePage: number;
  ads: ListItem[];
  topAds: ListItem[];
  brands: TaxonomyBrand[];
  conditionCounts: Record<string, number>;
  districts: LocationNode[]; // top-level locations with child city slugs
}

function toListItem(a: any, pinned: boolean, districtOf: Map<string, string>): ListItem {
  const location = String(a.location ?? '');
  return {
    id: String(a.id),
    slug: String(a.slug),
    url: `${IKMAN}/en/ad/${a.slug}`,
    title: String(a.title ?? ''),
    priceLkr: parsePrice(a.price),
    priceRaw: String(a.price ?? ''),
    location,
    locationDistrict: districtOf.get(location.toLowerCase()) ?? null,
    details: String(a.details ?? ''),
    imageBase: a.images?.base_uri ?? null,
    imageIds: Array.isArray(a.images?.ids) ? a.images.ids.map(String) : [],
    isMember: !!a.isMember,
    isAuthDealer: !!a.isAuthDealer,
    isVerified: !!a.isVerified,
    isFeatured: !!a.isFeaturedAd,
    isTopAd: pinned || !!a.isTopAd,
    isUrgent: !!a.isUrgentAd,
    shopName: a.shopName || null,
    membershipLevel: a.membershipLevel ?? null,
    adType: String(a.adType ?? 'for_sale'),
    categoryId: a.category?.id ?? null,
    postedAgo: String(a.timeStamp ?? ''),
    bumpedAgo: a.lastBumpUpDate ?? null,
    condition: conditionFromTitle(String(a.title ?? '')),
  };
}

export function parseListData(d: any): ListPage {
  const serp = d?.serp?.ads;
  if (!serp || serp.type !== 'Success') {
    return {
      ok: false, error: serp?.error?.message ?? `serp type ${serp?.type}`,
      total: 0, pageSize: 25, activePage: 0, ads: [], topAds: [], brands: [], conditionCounts: {}, districts: [],
    };
  }
  const data = serp.data;
  const dyn: any[] = data.filters?.dynamic ?? [];
  const brandFilter = dyn.find(f => f.key === 'brand');
  const condFilter = dyn.find(f => f.key === 'condition');
  const brands: TaxonomyBrand[] = (brandFilter?.values ?? []).map((b: any) => ({
    key: b.key, label: b.label, count: b.count ?? 0,
    models: (b.children ?? []).map((m: any) => ({ key: m.key, label: m.label, count: m.count ?? 0 })),
  }));
  const conditionCounts: Record<string, number> = {};
  for (const v of condFilter?.values ?? []) conditionCounts[v.key] = v.count;
  const locs: Record<string, any> = data.locations ?? {};
  const districts: LocationNode[] = Object.values(locs)
    .filter((l: any) => l.parentId === -1)
    .map((l: any) => ({
      id: l.id, slug: l.slug, name: l.name, count: Number(l.count ?? 0),
      children: (l.children ?? []).map((c: number) => locs[String(c)]?.slug).filter(Boolean),
    }));
  // city / district name -> district name (a district's own name maps to itself)
  const districtOf = new Map<string, string>();
  for (const l of Object.values(locs) as any[]) {
    const parent = l.parentId === -1 ? l : locs[String(l.parentId)];
    if (l.name && parent?.name) districtOf.set(String(l.name).toLowerCase(), String(parent.name));
  }
  return {
    ok: true,
    total: data.paginationData?.total ?? 0,
    pageSize: data.paginationData?.pageSize ?? 25,
    activePage: data.paginationData?.activePage ?? 0,
    ads: (data.ads ?? []).map((a: any) => toListItem(a, false, districtOf)),
    topAds: (data.topAds ?? []).map((a: any) => toListItem(a, true, districtOf)),
    brands,
    conditionCounts,
    districts,
  };
}

export function parseListPage(html: string): ListPage {
  return parseListData(extractInitialData(html));
}

export interface AdDetail {
  id: string;
  slug: string;
  url: string;
  title: string;
  description: string;
  priceLkr: number | null;
  priceRaw: string;
  negotiable: boolean;
  condition: Condition;
  brandKey: string | null;
  brandLabel: string | null;
  modelKey: string | null; // canonical, brand prefix stripped
  modelLabel: string | null;
  storageGb: number | null;
  ramGb: number | null;
  properties: Record<string, string>; // label -> value, all structured fields
  postedAt: string | null; // ISO
  deactivatesAt: string | null;
  views: number | null;
  locationCity: string | null;
  locationDistrict: string | null;
  isMember: boolean;
  isAuthDealer: boolean;
  isVerified: boolean;
  membershipLevel: string | null;
  adType: string;
  status: string;
  categoryId: number | null;
  imageUrls: string[];
}

export function parseAdData(d: any): AdDetail | null {
  const ad = d?.adDetail?.data?.ad;
  if (!ad) return null;
  const props: any[] = Array.isArray(ad.properties) ? ad.properties : [];
  const byKey = (k: string) => props.find(p => p.key === k);
  const brand = byKey('brand');
  const model = byKey('model');
  const properties: Record<string, string> = {};
  for (const p of props) properties[p.label] = String(p.value);

  // Storage: what the seller typed in the title/edition wins over the Storage dropdown,
  // which the M0 spike found contradicting titles (e.g. "128GB" title, 256 GB field).
  const titleMem = parseMemory(ad.title ?? '');
  const slugMem = parseMemory(slugEdition(ad.slug ?? ''));
  const storageGb = titleMem.storageGb ?? slugMem.storageGb ?? parseGbValue(byKey('memory')?.value);
  // RAM field is often nonsense (12 GB on an iPhone 13 Pro); keep it but don't rely on it.
  const ramGb = parseGbValue(byKey('ram')?.value) ?? titleMem.ramGb;

  const cond = conditionFromKey(byKey('condition')?.value_key);
  return {
    id: String(ad.id),
    slug: String(ad.slug),
    url: `${IKMAN}/en/ad/${ad.slug}`,
    title: String(ad.title ?? ''),
    description: String(ad.description ?? ''),
    priceLkr: parsePrice(ad.money?.amount),
    priceRaw: String(ad.money?.amount ?? ''),
    negotiable: !!ad.money?.negotiable,
    condition: cond !== 'unknown' ? cond : conditionFromTitle(String(ad.title ?? '')),
    brandKey: brand?.value_key ?? null,
    brandLabel: brand?.value ?? null,
    modelKey: brand?.value_key && model?.value_key && !/(^|-)other-model$/.test(model.value_key)
      ? canonicalModelKey(brand.value_key, model.value_key) : null,
    modelLabel: model?.value ?? null,
    storageGb,
    ramGb,
    properties,
    postedAt: ad.adDate ?? null,
    deactivatesAt: ad.deactivates ?? null,
    views: ad.statistics?.views ?? null,
    locationCity: ad.location?.name ?? null,
    locationDistrict: ad.area?.name ?? ad.location?.parent?.name ?? null,
    isMember: !!ad.isMember,
    isAuthDealer: !!ad.isAuthDealer,
    isVerified: !!ad.isVerified,
    membershipLevel: ad.membershipLevel ?? null,
    adType: String(ad.type ?? 'for_sale'),
    status: String(ad.status ?? ''),
    categoryId: ad.category?.id ?? null,
    imageUrls: (ad.images?.meta ?? []).map((m: any) => String(m.src)),
  };
}

export function parseAdPage(html: string): AdDetail | null {
  return parseAdData(extractInitialData(html));
}

/** Build a hotlinkable ikman image URL at a given size. */
export function imageUrl(base: string, slug: string, id: string, w = 620, h = 465): string {
  return `${base}/${slug}/${id}/${w}/${h}/fitted.jpg`;
}
