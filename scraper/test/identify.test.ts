import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { productKey, productKeyString, seriesModel, Taxonomy, titleModelLabel } from '../src/identify.ts';

const tax = new Taxonomy(JSON.parse(readFileSync(new URL('../taxonomy.json', import.meta.url), 'utf8')).brands);
const id = (t: string) => tax.identifyTitle(t);

test('longest taxonomy match wins', () => {
  assert.equal(id('Apple iPhone 13 Pro Max 256GB (Used)').model, 'iphone-13-pro-max');
  assert.equal(id('Apple iPhone 13 Pro 256GB (Used)').model, 'iphone-13-pro');
  assert.equal(id('Apple iPhone 13 (Used)').model, 'iphone-13');
  assert.equal(id('Apple iPhone 17 Pro Max 256GB (Brand New)').model, 'iphone-17-pro-max');
  assert.equal(id('Samsung Galaxy S24 Ultra 12/256GB (Used)').model, 'galaxy-s24-ultra');
});

test('naming styles of the same phone group together', () => {
  const a = productKey(id('Apple iPhone 14 Pro 256GB (Used)'));
  const b = productKey(id('Apple iPhone 14 Pro 256gb Deep Purple (Used)'));
  assert.ok(a && b);
  assert.equal(productKeyString(a), productKeyString(b));
  assert.equal(productKeyString(a), 'apple/iphone-14-pro/256/used');
});

test('no storage, unknown condition -> no product key', () => {
  assert.equal(productKey(id('Apple iPhone 13 Pro (Used)')), null);
  assert.equal(productKey(id('Apple iPhone 13 Pro 128GB')), null);
});

test('models missing from the dropdown fall back to the title', () => {
  const x = id('Oppo A18 5G 128GB (Used)');
  assert.equal(x.brand, 'oppo');
  assert.equal(x.modelSource, 'title');
  assert.equal(x.model, 'a18');
  assert.equal(titleModelLabel('Infinix Zero 30 (Used)', 'Infinix'), 'Zero 30');
});

test('catch-all series entries split into numbered models', () => {
  const tax2 = new Taxonomy([
    { key: 'zte', label: 'ZTE', count: 0, models: [{ key: 'zte-nubia', label: 'nubia', count: 0 }, { key: 'zte-blade', label: 'Blade', count: 0 }] },
    { key: 'oppo', label: 'Oppo', count: 0, models: [{ key: 'oppo-reno', label: 'Reno', count: 0 }] },
    { key: 'apple', label: 'Apple', count: 0, models: [{ key: 'apple-iphone-air', label: 'iPhone Air', count: 0 }] },
  ]);
  assert.equal(tax2.identifyTitle('ZTE nubia V80 Design 8GB 256GB (Used)').model, 'nubia-v80-design');
  assert.equal(tax2.identifyTitle('ZTE nubia V70 256GB (Used)').model, 'nubia-v70');
  assert.equal(tax2.identifyTitle('Oppo Reno 10 Pro 5G 256GB (Used)').model, 'reno-10-pro');
  // nothing numbered after the series name: keep the dropdown model
  assert.equal(tax2.identifyTitle('ZTE Blade 64GB (Used)').model, 'blade');
  assert.equal(tax2.identifyTitle('Apple iPhone Air 256GB (Used)').model, 'iphone-air');
  assert.equal(seriesModel('Google Pixel 7 Pro 128GB (Used)', 'Google', 'Pixel'), 'Pixel 7 Pro');
  assert.equal(seriesModel('Apple iPhone 13 (Used)', 'Apple', 'iPhone 13'), null);
  assert.equal(seriesModel('Samsung Galaxy Z Flip 5 256GB (Used)', 'Samsung', 'Galaxy Z Flip'), 'Galaxy Z Flip 5');
});
