import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyGpu, gpuCondition, identifyGpu } from '../src/gpu.ts';

const id = (t: string, d = '') => { const g = identifyGpu(t, d); return g.multi ? 'multi' : g.model ? `${g.modelLabel} ${g.vramGb ?? '?'}` : null; };

test('chip and memory from real ikman titles', () => {
  const cases: [string, string | null][] = [
    ['MSI GTX1660ti Gaming X', 'GTX 1660 Ti 6'],
    ['Galax GTX 1050 2GB', 'GTX 1050 2'],
    ['SAPPHIRE RX580 8GB VGA', 'RX 580 8'],
    ['Gigabyte Aorus RTX 3070TI', 'RTX 3070 Ti 8'],
    ['Asus Strix 970 4GB VGA', 'GTX 970 4'],
    ['MSI 1660', 'GTX 1660 6'],
    ['Gigabyte GeForce RTX™ 2070 8GB Graphics Card', 'RTX 2070 8'],
    ['Asus Dual-GTX1060-O3G (GTX1060 White Edition )', 'GTX 1060 3'],
    ['GeForce GTX 960 Gaming 4G', 'GTX 960 4'],
    ['Ryzen RX550GAMING 4GB', 'RX 550 4'],
    ['ASUS RX 6700XT 12GB', 'RX 6700 XT 12'],
    ['Sapphire RX 7900 XTX', 'RX 7900 XTX 24'],
    ['Gigabyte GT 630 2GB VGA', 'GT 630 2'],
    ['𝗥𝘅𝟱𝟱𝟬 𝟰𝗴𝗯', 'RX 550 4'],
    ['Gigabyte GeForce RTX 3060 Gaming OC Graphics Card', 'RTX 3060 ?'], // 8GB and 12GB exist: not guessed
    ['GTX 560 1GB / (4GB+4GB+2GB) DDR3 Samsung RAM Card', 'GTX 560 1'],
    ['HDMI TO VGA ADAPTER', null],
    ['Amd Ryzen 5 4600g', null],
    ['GTX 650 660 760 960 1050 1060 1660 RX 6700XT Graphic Cards Used Asus Msi', 'multi'],
  ];
  for (const [t, want] of cases) assert.equal(id(t), want, t);
  assert.equal(id('Nvidia', 'Zotac RTX 3060 12GB, used for gaming only'), 'RTX 3060 12'); // vague title: description
  assert.equal(identifyGpu('MSI RTX 4060 Ti 16GB').brand, 'nvidia');
  assert.equal(identifyGpu('MSI RTX 4060 Ti 16GB').model, 'rtx-4060-ti');
});

test('condition from the list page chip', () => {
  assert.equal(gpuCondition('Used'), 'used');
  assert.equal(gpuCondition('Brand New'), 'new');
});

test('GPU faults: a part that fails is that part, not a dead card', () => {
  assert.deepEqual(classifyGpu('GTX 1060 6GB - Power Issue').reasons, ['Power issue']);
  assert.deepEqual(classifyGpu('RX 580', 'Artifacts after 10 minutes of gaming').reasons, ['Artifacts on screen']);
  assert.deepEqual(classifyGpu('RTX 2060', 'one fan not working, card works fine').reasons, ['Fan fault']);
  assert.equal(classifyGpu('RTX 2060', 'one fan not working').severity, 'minor');
  assert.equal(classifyGpu('GTX 1070', 'No display. For parts').severity, 'critical');
  assert.ok(classifyGpu('RTX 3070', 'Used for mining 6 months, no issues').softNotes.includes('used for mining'));
  assert.ok(!classifyGpu('RTX 3070', 'Used for mining 6 months, no issues').defective);
  assert.ok(classifyGpu('HDMI TO VGA ADAPTER').notPhone);
  assert.ok(classifyGpu('GTX 1050 Ti', 'fake card, actually GT 730').replica);
});

test('a VGA Cards list ad becomes a graphics card row', async () => {
  const { gpuListRow } = await import('../src/ingest.ts');
  const it = { id: 'x1', slug: 's', url: 'u', title: 'MSI GTX 1060 3GB OC', priceLkr: 29000, priceRaw: 'Rs 29,000', location: 'Kandy',
    locationDistrict: 'Kandy', details: 'Used', imageBase: null, imageIds: [], isMember: false, isAuthDealer: false, isVerified: false,
    isFeatured: false, isTopAd: false, isUrgent: false, shopName: null, membershipLevel: null, adType: 'for_sale', categoryId: 902,
    postedAgo: '', bumpedAgo: null, condition: 'unknown' as const };
  const row = gpuListRow(it);
  assert.equal(row.category_id, 9021);
  assert.equal(row.brand, 'nvidia');
  assert.equal(row.model, 'gtx-1060');
  assert.equal(row.storage_gb, 3);
  assert.equal(row.condition, 'used');
  assert.equal(row.location_city, null);
  assert.equal(gpuListRow({ ...it, title: 'GTX 650 660 760 960 1060 VGA cards' }).is_not_phone, true);
});
