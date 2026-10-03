import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { Taxonomy } from '../src/identify.ts';
import { brandsFromRows, detailRow, mergeBrands, pageRows, taxonomyRows } from '../src/ingest.ts';
import { parseAdData, parseListData } from '../src/parse.ts';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const brands = JSON.parse(readFileSync(new URL('../taxonomy.json', import.meta.url), 'utf8')).brands;
const tax = new Taxonomy(brands);
const page = parseListData(fixture('list-page-1.json'));

test('page rows: unique ads with identity, classification and district', () => {
  const rows = pageRows(page, tax);
  assert.equal(new Set(rows.map(r => r.id)).size, rows.length);
  assert.ok(rows.length >= page.ads.length);
  const withModel = rows.filter(r => r.model).length;
  assert.ok(withModel / rows.length > 0.85, `only ${withModel}/${rows.length} identified`);
  assert.ok(rows.filter(r => r.location_district).length / rows.length > 0.9, 'districts not resolved');
  // a district name is not a town: the town is left for the ad page
  for (const r of rows) assert.notEqual(r.location_city, r.location_district);
  for (const r of rows) {
    assert.ok(Array.isArray(r.defect_reasons) && Array.isArray(r.image_ids));
    assert.ok(['new', 'used', 'refurbished', 'unknown'].includes(r.condition));
  }
});

test('detail rows never carry seller contact data', () => {
  for (const f of readdirSync(new URL('./fixtures/', import.meta.url)).filter(f => f.startsWith('ad-'))) {
    const ad = parseAdData(fixture(f));
    assert.ok(ad, f);
    const row = detailRow(ad);
    const json = JSON.stringify(row);
    assert.ok(!/contactCard|phoneNumbers/i.test(json), f);
    assert.equal(row.id, ad.id);
    assert.equal(typeof row.description, 'string');
    assert.ok(row.location_city && row.location_district, `${f}: town and district from the ad page`);
  }
});

test('wanted ads are not phones for sale', () => {
  const it = { ...page.ads[0], adType: 'to_buy' };
  const rows = pageRows({ ...page, ads: [it], topAds: [] }, tax);
  assert.equal(rows[0].is_not_phone, true);
});

test('taxonomy rows round-trip and merge with page brands', () => {
  const rows = taxonomyRows({ ...page, brands });
  assert.ok(rows.length > 1000);
  assert.ok(rows.some(r => r.brand === 'apple' && r.model === 'iphone-13-pro' && r.ikman_key === 'apple-iphone-13-pro'));
  const back = brandsFromRows(rows);
  assert.equal(back.find(b => b.key === 'apple')!.models.length, brands.find((b: any) => b.key === 'apple').models.length);

  // Stored taxonomy has only Apple; the page lists every brand (without models).
  const merged = mergeBrands(rows.filter(r => r.brand === 'apple'), page);
  assert.ok(merged.length >= page.brands.length);
  const t = new Taxonomy(merged);
  assert.equal(t.identifyTitle('Apple iPhone 13 Pro 256GB (Used)').model, 'iphone-13-pro');
  assert.equal(t.identifyTitle('Samsung Galaxy Zz9 128GB (Used)').brand, 'samsung');
});
