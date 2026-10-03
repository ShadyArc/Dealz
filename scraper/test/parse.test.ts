import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractInitialData } from '../src/extract.ts';
import { parseAdData, parseAdPage, parseListData, parseListPage } from '../src/parse.ts';

const fx = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const asHtml = (d: unknown) => `<html><script>window.apiURL = "x";</script><script>window.initialData = ${JSON.stringify(d)};</script></html>`;

test('extractInitialData reads the embedded JSON', () => {
  assert.deepEqual(extractInitialData(asHtml({ a: 1 })), { a: 1 });
  assert.throws(() => extractInitialData('<html></html>'));
});

test('list page: ads, pagination, brands, districts', () => {
  const lp = parseListPage(asHtml(fx('list-page-1.json')));
  assert.ok(lp.ok);
  assert.equal(lp.pageSize, 25);
  assert.equal(lp.activePage, 1);
  assert.ok(lp.total > 40_000);
  assert.ok(lp.ads.length >= 25);
  const a = lp.ads[0];
  assert.match(a.id, /^[0-9a-f]{24}$/);
  assert.ok(a.url.startsWith('https://ikman.lk/en/ad/'));
  assert.ok(a.title.length > 0);
  assert.ok(lp.ads.filter(x => x.priceLkr).length > 20);
  assert.ok(lp.brands.find(b => b.key === 'apple'));
  assert.ok(lp.conditionCounts.used > 0);
  const colombo = lp.districts.find(d => d.slug === 'colombo');
  assert.ok(colombo && colombo.children.includes('nugegoda'));
});

test('failed serp is reported, not thrown', () => {
  const lp = parseListData({ serp: { ads: { type: 'Failure', error: { status: 500, message: 'boom' } } } });
  assert.equal(lp.ok, false);
  assert.equal(lp.error, 'boom');
});

test('ad page: structured fields, no seller data', () => {
  const ad = parseAdPage(asHtml(fx('ad-6ac01564c480cf5233fd71bc.json')))!;
  assert.equal(ad.title, 'Apple iPhone 12 Pro Max 256GB (Used)');
  assert.equal(ad.priceLkr, 125000);
  assert.equal(ad.brandKey, 'apple');
  assert.equal(ad.modelKey, 'iphone-12-pro-max');
  assert.equal(ad.storageGb, 256);
  assert.equal(ad.condition, 'used');
  assert.ok(ad.postedAt);
  assert.ok(!('contactCard' in ad));
});

test('model keys with and without brand prefix map to the same canonical form', () => {
  assert.equal(parseAdData(fx('ad-6ac02228e9921356c1dddb3c.json'))!.modelKey, 'iphone-17-pro-max');
  assert.equal(parseAdData(fx('ad-6abfed251f031de51389d25e.json'))!.modelKey, 'iphone-14-pro-max');
});

test('title storage beats the storage dropdown; dropdown fills gaps', () => {
  // title says 128GB, dropdown says 256 GB
  assert.equal(parseAdData(fx('ad-6abfed251f031de51389d25e.json'))!.storageGb, 128);
  // "12GB RAM" in title is RAM, storage comes from dropdown
  const honor = parseAdData(fx('ad-6ab48d6f2694d0baa24788f9.json'))!;
  assert.equal(honor.storageGb, 256);
  assert.equal(honor.modelKey, '400');
  // no dropdown, title has "8GB 256GB"
  assert.equal(parseAdData(fx('ad-6abffc0c7e6aa7714dac2bd3.json'))!.storageGb, 256);
});

test('negotiable flag', () => {
  assert.equal(parseAdData(fx('ad-6abfe78590dcd162e5fc1261.json'))!.negotiable, true);
  assert.equal(parseAdData(fx('ad-6ac01564c480cf5233fd71bc.json'))!.negotiable, false);
});
