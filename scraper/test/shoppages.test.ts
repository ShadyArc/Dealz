import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonLdItems, parseSitemap, productPageItems, productSitemaps, wooPageItems } from '../src/shoppages.ts';

test('sitemap index and url sets, with last-changed dates', () => {
  const index = parseSitemap(`<?xml version="1.0"?><sitemapindex>
    <sitemap><loc>https://s.lk/post-sitemap.xml</loc><lastmod>2026-09-01</lastmod></sitemap>
    <sitemap><loc>https://s.lk/product-sitemap.xml</loc><lastmod>2026-10-03</lastmod></sitemap>
    <sitemap><loc>https://s.lk/product_cat-sitemap.xml</loc></sitemap></sitemapindex>`);
  assert.deepEqual(productSitemaps(index.sitemaps).map(s => s.loc), ['https://s.lk/product-sitemap.xml']);
  const set = parseSitemap('<urlset><url><loc>https://s.lk/product/a/</loc><lastmod>2026-10-01T10:00:00+05:30</lastmod></url><url><loc>https://s.lk/b?x=1&amp;y=2</loc></url></urlset>');
  assert.deepEqual(set.urls, [{ loc: 'https://s.lk/product/a/', lastmod: '2026-10-01T10:00:00+05:30' }, { loc: 'https://s.lk/b?x=1&y=2', lastmod: null }]);
});

const ld = (j: unknown) => `<html><script type="application/ld+json">${JSON.stringify(j)}</script></html>`;

test('JSON-LD Product with an Offer (and a price specification)', () => {
  const items = jsonLdItems(ld({ '@context': 'https://schema.org', '@graph': [
    { '@type': 'Product', name: 'Oscal Marine 2 (8GB/128GB)', url: 'https://b.lk/p/oscal',
      offers: [{ '@type': 'Offer', priceSpecification: [{ price: '68490.00', priceCurrency: 'LKR' }], availability: 'https://schema.org/InStock' }] },
  ] }), 'https://b.lk/p/oscal');
  assert.equal(items.length, 1);
  assert.equal(items[0].price, 68490);
  assert.equal(items[0].inStock, true);
  assert.equal(items[0].extId, 'https://b.lk/p/oscal#0');
});

test('JSON-LD ProductGroup: one item per variant; a descriptive SKU names it', () => {
  const html = ld([{ '@type': 'ProductGroup', name: 'iPhone 17 Pro', url: 'https://l.lk/iphone-17-pro', hasVariant: [
    { '@type': 'Product', name: 'iPhone 17 Pro - Orange', sku: 'iPhone 17 Pro 256GB Orange', color: 'Cosmic Orange',
      offers: { '@type': 'Offer', price: '409000.00', priceCurrency: 'LKR', availability: 'https://schema.org/OutOfStock' } },
    { '@type': 'Product', name: 'iPhone 17 Pro - Blue', sku: 'iPhone 17 Pro 1TB Blue',
      offers: { '@type': 'Offer', price: '575000.00', priceCurrency: 'LKR', availability: 'https://schema.org/LimitedAvailability' } },
  ] }, { '@type': 'BreadcrumbList' }]);
  const items = jsonLdItems(html, 'https://l.lk/category');
  assert.equal(items.length, 2);
  assert.equal(items[0].name, 'iPhone 17 Pro 256GB Orange');
  assert.equal(items[0].inStock, false);
  assert.equal(items[1].inStock, true);
  // same id whether read from a category page or the product page
  assert.equal(items[0].extId, 'https://l.lk/iphone-17-pro#iPhone 17 Pro 256GB Orange');
});

test('JSON-LD in another currency is ignored', () => {
  assert.equal(jsonLdItems(ld({ '@type': 'Product', name: 'X', offers: { price: '999', priceCurrency: 'USD' } }), 'u').length, 0);
});

test('WooCommerce page: variations with their option labels', () => {
  const vars = JSON.stringify([
    { variation_id: 13432, display_price: 381100, is_in_stock: false, attributes: { attribute_pa_color: 'deep-purple', 'attribute_pa_warranty-conditions': 'applecare-warranty' }, image: { src: 'https://x.lk/1.png' } },
    { variation_id: 13435, display_price: 0, is_in_stock: true, attributes: {} },
  ]).replace(/"/g, '&quot;');
  const html = `<header><span class="woocommerce-Price-amount amount"><bdi>LKR 0.00</bdi></span></header>
    <h1 class="product_title entry-title">  Apple iPhone 14 Pro 128GB </h1>
    <label for="pa_color">Color</label><label for="pa_warranty-conditions">Warranty</label>
    <form data-product_variations="${vars}"></form>`;
  const items = wooPageItems(html, 'https://x.lk/p/iphone');
  assert.equal(items.length, 1); // the zero-price variation is dropped
  assert.deepEqual(items[0], {
    extId: '13432', name: 'Apple iPhone 14 Pro 128GB', attrs: 'Color: deep purple, Warranty: applecare warranty',
    url: 'https://x.lk/p/iphone', image: 'https://x.lk/1.png', price: 381100, inStock: false,
  });
});

test('WooCommerce page: simple product, sale price, ignoring the header mini cart', () => {
  const html = `<span class="woocommerce-Price-amount amount"><bdi>LKR 0.00</bdi></span>
    <h1 class="product_title">Galaxy Buds 3</h1>
    <p class="price"><del><span class="woocommerce-Price-amount amount"><bdi>LKR 39,900.00</bdi></span></del>
      <ins><span class="woocommerce-Price-amount amount"><bdi>LKR 34,900.00</bdi></span></ins></p>
    <p class="stock in-stock">In stock</p><button name="add-to-cart" value="777">Add</button>`;
  const [item] = productPageItems(html, 'https://x.lk/p/buds');
  assert.equal(item.price, 34900);
  assert.equal(item.extId, '777');
  assert.equal(item.inStock, true);
});

test('pages that are not products give nothing', () => {
  assert.deepEqual(productPageItems('<html><h1>Blog post</h1></html>', 'u'), []);
});

test('Shopify page: variants from the page script, stock from the theme JSON, prices in cents', () => {
  const meta = { product: { id: 1, variants: [
    { id: 11, price: 31290000, name: 'iPhone 15 - Blue / 128GB / Gnext', public_title: 'Blue / 128GB / Gnext' },
    { id: 12, price: 35990000, name: 'iPhone 15 - Blue / 256GB / Gnext', public_title: 'Blue / 256GB / Gnext' },
  ] } };
  const html = `<script>var meta = ${JSON.stringify(meta)};\nfor (var attr in meta) {}</script>
    <script type="application/json" data-variants>${JSON.stringify([{ id: 11, available: true }, { id: 12, available: false }])}</script>`;
  const items = productPageItems(html, 'https://f.lk/products/iphone-15?x=1');
  assert.equal(items.length, 2);
  assert.deepEqual(items.map(i => [i.price, i.inStock, i.url]), [
    [312900, true, 'https://f.lk/products/iphone-15?variant=11'],
    [359900, false, 'https://f.lk/products/iphone-15?variant=12'],
  ]);
  assert.equal(items[1].name, 'iPhone 15 - Blue / 256GB / Gnext');
});
