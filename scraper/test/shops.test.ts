import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Taxonomy } from '../src/identify.ts';
import { parseShopify, parseWoo, phoneName, shopCategory, shopNote, shopRow, type RawShopItem } from '../src/shops.ts';

const tax = new Taxonomy(JSON.parse(readFileSync(new URL('../taxonomy.json', import.meta.url), 'utf8')).brands);
const item = (name: string, attrs = '', price = 100000): RawShopItem => ({ extId: '1', name, attrs, url: 'https://x', image: null, price, inStock: true });
const key = (name: string, attrs = '') => shopRow(item(name, attrs), tax).key;

test('accessories and used items are never compared', () => {
  for (const n of ['Spigen iPhone 15 Pro Ultra Hybrid Case', 'Green Lion 9H Tempered Glass for iPhone 15', 'Apple 20W USB-C Charger',
    'Apple iPhone 13 128GB (Used)', 'Samsung Galaxy S24 Refurbished', 'Anker Power Bank 20000mAh']) {
    assert.equal(shopCategory(n), null, n);
  }
  assert.equal(shopCategory('Samsung Galaxy Buds 3'), 'audio');
  assert.equal(shopCategory('Apple iPad Air 11 M3 128GB'), 'tablet');
  assert.equal(shopCategory('DJI Osmo Pocket 3'), 'camera');
});

test('phones use the ikman model list, storage from options or name', () => {
  assert.equal(key('APPLE IPHONE 18 PRO', 'Memory: 256GB, Color: Glacier, Warranty: 1 Year Apple Care warranty'), 'phone:apple/iphone-18-pro/256');
  assert.equal(key('Apple iPhone 18 Pro 256GB'), 'phone:apple/iphone-18-pro/256');
  assert.equal(key('iPhone 14 (128GB) Price in Sri Lanka', 'Colors: Red'), 'phone:apple/iphone-14/128');
  assert.equal(key('XIAOMI REDMI NOTE 15 PRO PLUS', 'Memory: 256GB'), key('Xiaomi Redmi Note 15 Pro+ 256GB'));
  assert.equal(key('Samsung Galaxy Z Fold8 Ultra 256GB'), key('Samsung Galaxy Z Fold 8 Ultra 256GB'));
  assert.notEqual(key('Samsung Galaxy Z Fold 8 256GB'), key('Samsung Galaxy Z Fold 8 Ultra 256GB'));
  assert.equal(key('Apple iPhone 16 Pro'), null); // no storage: can't compare
  // RAM, when a shop states it, separates variants
  assert.notEqual(key('Samsung Galaxy A26 6GB RAM 128GB'), key('Samsung Galaxy A26 8GB RAM 128GB'));
  assert.equal(key('Samsung Galaxy A26 8GB RAM 128GB'), key('Samsung Galaxy A26', 'Memory: 128GB, Ram: 8GB'));
  assert.equal(shopRow(item('Samsung Galaxy A26 8/128GB'), tax).title, 'Samsung Galaxy A26 8/128GB');
});

test('other products: same model, different naming', () => {
  assert.equal(key('Samsung Galaxy Buds 3'), key('Galaxy Buds3 - Silver'));
  assert.equal(key('JBL Tune 510BT Wireless On-Ear Bluetooth Headphones'), key('JBL Tune 510BT Headphones Black'));
  assert.notEqual(key('Xiaomi Redmi Watch 6 Active'), key('Redmi Watch 6 Lite Smartwatch'));
  assert.notEqual(key('Apple iPad Mini 7 5G 128GB'), key('Apple iPad Mini 7 WiFi 128GB'));
  assert.equal(key('Apple iPad Mini 7'), null); // tablet without storage
});

test('notes keep RAM, eSIM and the shop warranty wording', () => {
  assert.equal(shopNote('Apple iPhone 15 128GB E-Sim', ''), 'eSIM');
  assert.equal(shopNote('vivo V70 FE 12GB RAM 256GB', 'Colour: Blue, Warranty: 2 Years Warranty'), '12GB RAM · 2 Years Warranty');
  assert.equal(phoneName('Samsung Galaxy Z Fold8 Ultra 12GB | 512GB'), 'Samsung Galaxy Z Fold 8 Ultra 12GB 512GB');
});

test('feeds: WooCommerce skips variable parents, Shopify gives one item per variant', () => {
  const woo = parseWoo([
    { id: 1, type: 'variable', name: 'X', prices: { price: '100', currency_minor_unit: 0 } },
    { id: 2, type: 'variation', name: 'Apple iPhone 18 Pro', variation: 'Memory: 256GB, Color: Blue', permalink: 'https://s/p',
      prices: { price: '54490000', currency_minor_unit: 2 }, is_in_stock: true, images: [{ src: 'https://s/i.jpg' }] },
  ]);
  assert.equal(woo.length, 1);
  assert.equal(woo[0].price, 544900);
  assert.equal(woo[0].attrs, 'Memory: 256GB, Color: Blue');
  const shop = parseShopify({ products: [{ title: 'Galaxy Buds 3', handle: 'buds-3', options: [{ name: 'Color' }],
    variants: [{ id: 7, price: '36990.00', available: true, option1: 'Silver' }, { id: 8, price: '36990.00', available: false, option1: 'White' }], images: [] }] }, 'https://shop');
  assert.equal(shop.length, 2);
  assert.equal(shop[1].inStock, false);
  assert.equal(shop[0].url, 'https://shop/products/buds-3?variant=7');
});
