import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Taxonomy } from '../src/identify.ts';
import { aiKey, aiTitle, modelSlug, parseShopAi, shopAiRequest } from '../src/shopai.ts';

const tax = new Taxonomy(JSON.parse(readFileSync(new URL('../taxonomy.json', import.meta.url), 'utf8')).brands);
const p = (o: Partial<Parameters<typeof aiKey>[0]>) => ({ id: 'x', device: true, category: null, brand: null, model: null, storage_gb: null, ram_gb: null, variant: null, ...o });

test('request lists every name with its options', () => {
  const body = shopAiRequest([{ id: 'a1', name: 'Galaxy Buds3', attrs: 'Color: Silver' }, { id: 'b2', name: 'JBL Go 4', attrs: '' }]);
  const text = body.contents[0].parts[0].text;
  assert.match(text, /### id: a1\nname: Galaxy Buds3\noptions: Color: Silver/);
  assert.match(text, /### id: b2\nname: JBL Go 4$/);
});

test('reply parsing keeps only asked ids and sane values', () => {
  const r = parseShopAi(JSON.stringify({ results: [
    { id: 'a1', device: true, category: 'audio', brand: 'Samsung', model: 'Galaxy Buds3', storage_gb: null, ram_gb: null, variant: null },
    { id: 'zz', device: true, category: 'audio', brand: 'x', model: 'y' },
    { id: 'b2', device: false, category: 'audio', brand: 'spigen', model: 'Case', storage_gb: 999, ram_gb: 64, variant: null },
  ] }), ['a1', 'b2']);
  assert.equal(r.length, 2);
  assert.equal(r[0].brand, 'samsung');
  assert.equal(r[1].category, null);        // not a device -> no category
  assert.equal(r[1].storage_gb, null);      // 999 GB isn't a storage size
  assert.equal(r[1].ram_gb, null);
});

test('keys: phones through the ikman list, others by brand + official model (+ variant)', () => {
  assert.equal(aiKey(p({ category: 'phone', brand: 'apple', model: 'iPhone 16 Pro', storage_gb: 256 }), tax), 'phone:apple/iphone-16-pro/256');
  assert.equal(aiKey(p({ category: 'phone', brand: 'apple', model: 'iPhone 16 Pro' }), tax), null); // no storage
  assert.equal(aiKey(p({ category: 'audio', brand: 'samsung', model: 'Galaxy Buds 3 Pro' }), tax), 'audio:samsung/galaxy-buds3-pro');
  assert.equal(aiKey(p({ category: 'audio', brand: 'samsung', model: 'Galaxy Buds3 Pro' }), tax), 'audio:samsung/galaxy-buds3-pro');
  assert.equal(aiKey(p({ category: 'watch', brand: 'samsung', model: 'Galaxy Watch Ultra', variant: '47mm' }), tax), 'watch:samsung/galaxy-watch-ultra-47mm');
  assert.equal(aiKey(p({ category: 'tablet', brand: 'apple', model: 'iPad Air 11 M3', storage_gb: 128, variant: 'Cellular' }), tax), 'tablet:apple/ipad-air11-m3-cellular/128');
  assert.equal(aiKey(p({ device: false, category: null, brand: 'spigen', model: 'Case' }), tax), null);
});

test('titles and slugs', () => {
  assert.equal(aiTitle(p({ brand: 'jbl', model: 'Tune 520BT' })), 'JBL Tune 520BT');
  assert.equal(aiTitle(p({ brand: 'samsung', model: 'Galaxy Tab S10 FE', storage_gb: 128, ram_gb: 8 })), 'Samsung Galaxy Tab S10 FE 8/128GB');
  assert.equal(modelSlug('Redmi Note 15 Pro+'), 'redmi-note15-pro-plus');
  assert.equal(modelSlug('WH-1000XM5'), 'wh-1000xm5');
});
