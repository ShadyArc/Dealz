import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalModelKey, conditionFromTitle, parseGbValue, parseMemory, parsePrice, roughModelFromTitle } from '../src/normalize.ts';

test('parsePrice', () => {
  assert.equal(parsePrice('Rs 123,900'), 123900);
  assert.equal(parsePrice('Rs 406,000'), 406000);
  assert.equal(parsePrice('Rs 1'), null);
  assert.equal(parsePrice('Rs 123,456'), null);
  assert.equal(parsePrice('Negotiable'), null);
  assert.equal(parsePrice(''), null);
  assert.equal(parsePrice('$ 500'), null);
});

test('conditionFromTitle', () => {
  assert.equal(conditionFromTitle('Apple iPhone 13 128GB (Used)'), 'used');
  assert.equal(conditionFromTitle('Apple iPhone 17 Pro Max 256GB (Brand New)'), 'new');
  assert.equal(conditionFromTitle('Samsung A10 (Refurbished)'), 'refurbished');
  assert.equal(conditionFromTitle('iPhone 13'), 'unknown');
});

test('parseMemory', () => {
  assert.deepEqual(parseMemory('Apple iPhone 13 128GB (Used)'), { storageGb: 128, ramGb: null });
  assert.deepEqual(parseMemory('Samsung Galaxy A57 12/256GB (Brand New)'), { storageGb: 256, ramGb: 12 });
  assert.deepEqual(parseMemory('Xiaomi Redmi 9 3GB /32GB (Used)'), { storageGb: 32, ramGb: 3 });
  assert.deepEqual(parseMemory('Moto E13 8GB RAM (Used)'), { storageGb: null, ramGb: 8 });
  assert.deepEqual(parseMemory('Google Pixel 8 128GB/256GB 8GB RAM (Used)'), { storageGb: null, ramGb: 8 });
  assert.deepEqual(parseMemory('Apple iPhone 15 Pro Max 1TB (Used)'), { storageGb: 1024, ramGb: null });
  assert.deepEqual(parseMemory('apple-iphone-13-pro-256gb-used-for-sale-kurunegala-519'), { storageGb: 256, ramGb: null });
  assert.deepEqual(parseMemory('Apple iPhone 13 Pro (Used)'), { storageGb: null, ramGb: null });
  assert.deepEqual(parseMemory('Samsung Galaxy A53 5G (Used)'), { storageGb: null, ramGb: null });
});

test('parseGbValue', () => {
  assert.equal(parseGbValue('256 GB'), 256);
  assert.equal(parseGbValue('1 TB'), 1024);
  assert.equal(parseGbValue('Other'), null);
});

test('canonicalModelKey strips brand prefix only when present', () => {
  assert.equal(canonicalModelKey('apple', 'apple-iphone-13-pro'), 'iphone-13-pro');
  assert.equal(canonicalModelKey('apple', 'iphone-17-pro-max'), 'iphone-17-pro-max');
});

test('roughModelFromTitle', () => {
  assert.equal(roughModelFromTitle('Apple iPhone 13 Pro 256GB (Used)', 'Apple'), 'iPhone 13 Pro');
  assert.equal(roughModelFromTitle('Samsung Galaxy A57 12/256GB (Brand New)', 'Samsung'), 'Galaxy A57');
});
