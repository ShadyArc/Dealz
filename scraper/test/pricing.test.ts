import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucket, computeStats, pctBelow, sellerSamples, tierFor, DEFAULT_DEAL_TIERS, DEFAULT_SETTINGS } from '../src/pricing.ts';

test('computeStats needs a minimum sample', () => {
  assert.equal(computeStats([100, 200, 300, 400]), null);
  const s = computeStats([100, 110, 120, 130, 140]);
  assert.ok(s);
  assert.equal(s.median, 120);
});

test('computeStats ignores wild outliers', () => {
  const s = computeStats([100_000, 102_000, 98_000, 101_000, 99_000, 100_500, 5_000_000]);
  assert.ok(s);
  assert.equal(s.n, 6);
  assert.equal(s.median, 100_250);
});

test('pctBelow and tiers', () => {
  assert.equal(pctBelow(80, 100), 20);
  assert.equal(tierFor(9.9, DEFAULT_DEAL_TIERS), null);
  assert.equal(tierFor(10, DEFAULT_DEAL_TIERS), 'Deal');
  assert.equal(tierFor(25, DEFAULT_DEAL_TIERS), 'Great');
  assert.equal(tierFor(31, DEFAULT_DEAL_TIERS), 'AAA');
});

test('bucket routes ads to the right feed', () => {
  const stats = { n: 10, median: 100_000, p25: 90_000, p75: 110_000, trimmedMean: 100_000 };
  const base = { stats, defective: false, replica: false, notPhone: false };
  assert.deepEqual(bucket({ ...base, price: 75_000 }), { feed: 'deals', tier: 'Great', pct: 25 });
  assert.deepEqual(bucket({ ...base, price: 50_000 }), { feed: 'suspicious', pct: 50 });
  assert.equal(bucket({ ...base, price: 95_000 }).feed, 'none');
  assert.deepEqual(bucket({ ...base, price: 40_000, defective: true }), { feed: 'damaged', tier: 'Very low', pct: 60 });
  assert.deepEqual(bucket({ ...base, price: 80_000, defective: true }), { feed: 'damaged', tier: 'Slightly low', pct: 20 });
  assert.equal(bucket({ ...base, price: 30_000, replica: true }).feed, 'none');
  assert.equal(bucket({ ...base, stats: null, price: 30_000 }).feed, 'none');
});

test('a dealer reposting one phone counts once', () => {
  const dealer = Array.from({ length: 100 }, (_, i) => ({ id: `d${i}`, shopName: 'Phone World', price: 11_500 + (i % 3) }));
  const privateSellers = [60_000, 62_000, 65_000, 66_000, 70_000].map((price, i) => ({ id: `p${i}`, shopName: null, price }));
  const prices = sellerSamples([...dealer, ...privateSellers]);
  assert.equal(prices.length, 6);
  assert.ok(prices.includes(11_501));
  // one dealer sample at 11.5k is now an outlier against five private sellers
  assert.deepEqual(computeStats(prices), { n: 5, median: 65_000, p25: 62_000, p75: 66_000, trimmedMean: 64_600 });
});

test('computeStats respects a configured minimum sample', () => {
  assert.equal(computeStats([100, 110, 120], 3)!.median, 110);
  assert.equal(computeStats([100, 110, 120, 130, 140], 6), null);
});

test('minor faults stay in deals unless the owner lowers the damaged threshold', () => {
  const stats = { n: 10, median: 100_000, p25: 90_000, p75: 110_000, trimmedMean: 100_000 };
  const weakBattery = { price: 75_000, stats, defective: true, severity: 'minor' as const, replica: false, notPhone: false };
  assert.deepEqual(bucket(weakBattery), { feed: 'deals', tier: 'Great', pct: 25 });
  assert.deepEqual(bucket(weakBattery, { ...DEFAULT_SETTINGS, damagedFrom: 'minor' }), { feed: 'damaged', tier: 'Slightly low', pct: 25 });
  assert.equal(bucket({ ...weakBattery, severity: 'major' }).feed, 'damaged');
  assert.equal(bucket({ ...weakBattery, severity: 'major' }, { ...DEFAULT_SETTINGS, damagedFrom: 'critical' }).feed, 'deals');
});

test('deal levels need the rupee saving as well as the percentage', () => {
  // cheap phone: 15% but only Rs 3,000 off -> not a deal
  const cheap = { n: 10, median: 20_000, p25: 18_000, p75: 22_000, trimmedMean: 20_000 };
  assert.equal(bucket({ price: 17_000, stats: cheap, defective: false, replica: false, notPhone: false }).feed, 'none');
  // 35% but only Rs 14,000 off: fails AAA's Rs 20,000, meets Great (20% + Rs 10,000)
  const mid = { n: 10, median: 40_000, p25: 36_000, p75: 44_000, trimmedMean: 40_000 };
  assert.deepEqual(bucket({ price: 26_000, stats: mid, defective: false, replica: false, notPhone: false }), { feed: 'deals', tier: 'Great', pct: 35 });
  // expensive phone: 20% and Rs 30,000 off -> Great
  const dear = { n: 10, median: 150_000, p25: 140_000, p75: 160_000, trimmedMean: 150_000 };
  assert.deepEqual(bucket({ price: 120_000, stats: dear, defective: false, replica: false, notPhone: false }), { feed: 'deals', tier: 'Great', pct: 20 });
  assert.equal(tierFor(35, DEFAULT_DEAL_TIERS, 14_000), 'Great');
  assert.equal(tierFor(35, DEFAULT_DEAL_TIERS), 'AAA'); // no gap given: % only
});
