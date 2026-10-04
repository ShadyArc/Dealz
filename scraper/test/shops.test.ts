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

test('iPads: generation, year or chip all give the same model; generations and sizes stay apart', () => {
  const air13 = key('Apple iPad Air 7 2025 11″ M3 WiFi 128GB');
  assert.equal(air13, 'tablet:apple/ipad-air-11-m3-wifi/128');
  assert.equal(key('Apple iPad Air 11 inch M3 Chip 128GB WiFi Only (2025)'), air13);
  assert.notEqual(key('Apple iPad Air 2026 11″ M4 WiFi 128GB'), air13);
  assert.equal(key('iPad Air 11″ Wifi (M4)', 'Color: Space Grey, Capacity: 128GB'), 'tablet:apple/ipad-air-11-m4-wifi/128');
  assert.equal(key('Apple iPad Air 7 2025 11″ M3 WiFi 128GB + Cellular'), 'tablet:apple/ipad-air-11-m3-cellular/128');
  assert.equal(key('Apple iPad (2025) 11th Gen 128GB WiFi'), 'tablet:apple/ipad-a16-wifi/128');
  assert.equal(key('Apple iPad 2025 11th Gen (128GB WiFi) Price in Sri Lanka'), 'tablet:apple/ipad-a16-wifi/128');
  assert.equal(key('iPad mini 7 - 256GB WiFI Blue'), 'tablet:apple/ipad-mini-a17-pro-wifi/256');
  assert.equal(key('Apple iPad Pro M5 13 inch 512GB WiFi + Cellular (2025)'), key('iPad Pro 13 inch M5 Chip (2025) - 512GB WIFI+Cellular Silver'));
  assert.notEqual(key('Apple iPad Pro M5 11 inch 256GB WiFi'), key('Apple iPad Pro M5 13 inch 256GB WiFi'));
  assert.equal(shopRow(item('Apple iPad Air 2026 11″ M4 WiFi 128GB'), tax).title, 'Apple iPad Air 11″ M4 WiFi 128GB');
  assert.equal(key('MacBook Air 15 inch M4 16GB 512GB'), 'laptop:apple/macbook-air-15-m4/512/16r');
});

test('series-only ikman models take the model from the shop name', () => {
  const air = key('ZTE nubia Air 5G 8GB RAM 256GB');
  assert.notEqual(air, key('ZTE Nubia Air Pro 5G (8GB/256GB)'));
  assert.equal(key('ZTE Nubia Air Pro 5G (8GB/256GB)'), key('ZTE Nubia Air Pro 5G 8GB RAM 256GB'));
  assert.equal(key('Apple iPhone Air 256GB Sky Blue'), key('Apple iPhone Air 256GB'));
});
