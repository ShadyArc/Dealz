import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { productKey, productKeyString, Taxonomy, titleModelLabel } from '../src/identify.ts';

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
