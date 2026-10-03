import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, isClean } from '../src/defects.ts';

test('clean ads stay clean', () => {
  for (const [t, d] of [
    ['Apple iPhone 13 128GB (Used)', 'Good condition. No issues. Battery health 88%. Box and charger.'],
    ['Samsung Galaxy S23 Ultra (Used)', 'Never repaired, issue free phone. Call now. If any problem call us.'],
    ['Apple iPhone 15 Pro 256GB (Brand New)', '1 year warranty, sealed pack'],
    ['Apple iPhone 17 Pro 256GB (Brand New)', 'Looking for the Best Deals on Brand-New & Used Mobile Phones? Visit us!'],
  ]) {
    const c = classify(t, d);
    assert.ok(isClean(c), `${t}: ${c.reasons}`);
  }
});

test('defects are detected with severity', () => {
  let c = classify('Apple iPhone 12 (Used)', 'Display cracked but fully working');
  assert.ok(c.defective); assert.equal(c.severity, 'major'); assert.ok(c.reasons.includes('screen damage'));

  c = classify('Apple iPhone 11 (Used)', 'Face ID not working, everything else ok');
  assert.ok(c.defective); assert.ok(c.reasons.includes('Face ID / Touch ID issue'));

  c = classify('Samsung A52 (Used)', 'dead phone for parts');
  assert.equal(c.severity, 'critical');

  c = classify('Apple iPhone 11 (Used)', 'weak battery, need service');
  assert.equal(c.severity, 'minor');

  c = classify('Apple iPhone XR (Used)', 'Small issue in the speaker');
  assert.ok(c.defective);
});

test('locks', () => {
  const c = classify('Apple iPhone 13 (Used)', 'iCloud locked, sell for parts');
  assert.ok(c.locked); assert.ok(c.defective); assert.equal(c.severity, 'critical');
  assert.ok(classify('Apple iPhone 14 Pro (Used)', 'MDM device').locked);
  assert.ok(classify('Samsung S21 (Used)', 'FRP lock').locked);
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
