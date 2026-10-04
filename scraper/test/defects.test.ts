import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, isClean } from '../src/defects.ts';

test('clean ads stay clean', () => {
  for (const [t, d] of [
    ['Apple iPhone 13 128GB (Used)', 'Good condition. No issues. Battery health 88%. Box and charger.'],
    ['Samsung Galaxy S23 Ultra (Used)', 'Never repaired, issue free phone. Call now. If any problem call us.'],
    ['Apple iPhone 15 Pro 256GB (Brand New)', '1 year warranty, sealed pack'],
    ['Apple iPhone 17 Pro 256GB (Brand New)', 'Looking for the Best Deals on Brand-New & Used Mobile Phones? Visit us!'],
    ['Apple iPhone 13 (Used)', 'Face ID working, True Tone working, all functions working perfectly'],
  ]) {
    const c = classify(t, d);
    assert.ok(isClean(c), `${t}: ${c.reasons}`);
  }
});

test('defects are detected with severity', () => {
  let c = classify('Apple iPhone 12 (Used)', 'Display cracked but fully working');
  assert.ok(c.defective); assert.equal(c.severity, 'major'); assert.deepEqual(c.reasons, ['Screen cracked']);

  c = classify('Apple iPhone 11 (Used)', 'Face ID not working, everything else ok');
  assert.deepEqual(c.reasons, ['Face ID not working']);

  c = classify('Samsung A52 (Used)', 'dead phone for parts');
  assert.equal(c.severity, 'critical');

  c = classify('Apple iPhone 11 (Used)', 'weak battery, need service');
  assert.equal(c.severity, 'minor');

  c = classify('Apple iPhone XR (Used)', 'Small issue in the speaker');
  assert.ok(c.defective);
});

test('a part that does not work is that part, never "won\'t turn on"', () => {
  const cases: [string, string[]][] = [
    ['SIM card slot not working / can use through WiFi as normal / Face ID working', ['SIM / network not working']],
    ['Note: Selfy Camera & Sound/Speaker are not working. All other functions working', ['Front camera fault', 'Speaker / mic fault']],
    ['Touch ID not working, otherwise perfect', ['Touch ID / fingerprint not working']],
    ['touch id dead', ['Touch ID / fingerprint not working']],
    ['Face id issue. Fingerprint not working', ['Face ID not working']],
  ];
  for (const [d, want] of cases) {
    const c = classify('Apple iPhone 13 (Used)', d);
    for (const w of want) assert.ok(c.reasons.includes(w), `${d}: ${c.reasons}`);
    assert.ok(!c.reasons.includes("Won't turn on"), `${d}: ${c.reasons}`);
    assert.notEqual(c.severity, 'critical', d);
  }
  assert.deepEqual(classify('Apple iPhone 11 (Used)', 'Phone is dead, not turning on').reasons, ["Won't turn on"]);
});

test('back glass is not the screen', () => {
  assert.deepEqual(classify('Apple iPhone 13 (Used)', 'Back glass cracked, screen perfect').reasons, ['Back glass cracked']);
  assert.deepEqual(classify('Apple iPhone 14 (Used)', 'Screen cracked Back cracked 78% battery health').reasons.sort(),
    ['Back glass cracked', 'Screen cracked']);
  assert.deepEqual(classify('Apple iPhone 12 (Used)', 'small crack on the back').reasons, []); // too vague for keywords: left to the AI
});

test('locks, including bypassed phones', () => {
  const c = classify('Apple iPhone 13 (Used)', 'iCloud locked, sell for parts');
  assert.ok(c.locked); assert.ok(c.defective); assert.equal(c.severity, 'critical');
  assert.ok(classify('Apple iPhone 14 Pro (Used)', 'MDM device').locked);
  assert.ok(classify('Samsung S21 (Used)', 'FRP lock').locked);
  const b = classify('Apple iPhone 12 Pro (Used)', 'Bypass phone, wifi use only');
  assert.ok(b.locked); assert.ok(b.reasons.includes('iCloud bypassed (WiFi only)')); assert.equal(b.severity, 'critical');
  assert.ok(classify('Apple iPhone 11 (Used)', 'hello screen bypassed').locked);
});

test('replicas and non-phones are excluded from the clean set', () => {
  const r = classify('Apple iPhone 17 Air 512GB AAA REPLICA (Brand New)', '');
  assert.ok(r.replica); assert.ok(!isClean(r));
  assert.ok(classify('Apple iPhone 13 (Used)', 'First copy, looks original').replica);
  assert.ok(classify('Wanted iPhone 13 (Used)', '').notPhone);
});

test('soft notes are not defects', () => {
  const c = classify('Apple iPhone 12 (Used)', 'Original display replaced at Apple store. No box.');
  assert.ok(!c.defective);
  assert.ok(c.softNotes.includes('parts replaced'));
  assert.ok(c.softNotes.includes('no bill / box'));
});
