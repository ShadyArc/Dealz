import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FRESH_SLICES, freshSlices } from '../src/crawl.ts';
import { listUrl } from '../src/fetcher.ts';

test('fresh slices rotate through every slice, a few per poll', () => {
  const seen = new Set<string>();
  for (let tick = 0; tick < FRESH_SLICES.length; tick++) {
    const got = freshSlices(tick);
    assert.equal(got.length, 3);
    for (const s of got) seen.add(JSON.stringify(s));
  }
  assert.equal(seen.size, FRESH_SLICES.length);
  assert.deepEqual(freshSlices(0), freshSlices(FRESH_SLICES.length)); // full cycle repeats
});

test('fresh slices are plain robots-allowed list pages', () => {
  assert.equal(listUrl(FRESH_SLICES[0]), 'https://ikman.lk/en/ads/c/sri-lanka/mobile-phones/used');
  assert.equal(listUrl(FRESH_SLICES[1]), 'https://ikman.lk/en/ads/colombo/mobile-phones');
  for (const s of FRESH_SLICES) assert.ok(!listUrl(s).includes('?'));
});
