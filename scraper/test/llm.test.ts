import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adsPrompt, parseVerdicts, requestBody, verdictRow } from '../src/llm.ts';

const ad = { id: 'a1', title: 'iPhone 13 128GB', description: 'Face ID   not working.\nBattery 86%', condition: 'used', price_lkr: 120000 };

test('prompt lists each ad with its id and squashed description', () => {
  const p = adsPrompt([ad, { ...ad, id: 'b2', description: null }]);
  assert.match(p, /### id: a1\ntitle: iPhone 13 128GB\nlisted condition: used · price: Rs 120000\ndescription: Face ID not working. Battery 86%/);
  assert.match(p, /### id: b2[\s\S]*description: \(none\)/);
  assert.equal(requestBody([ad]).generationConfig.responseMimeType, 'application/json');
});

test('parse keeps asked ids only, drops unknown codes and junk, tolerates code fences', () => {
  const text = '```json\n' + JSON.stringify({ results: [
    { id: 'a1', not_phone: false, replica: false, lock: null,
      faults: [{ fault: 'face_id', detail: 'face id off' }, { fault: 'made_up', detail: 'x' }, { fault: 'face_id', detail: 'dup' }],
      notes: ['battery health 86%'] },
    { id: 'zz', not_phone: true, replica: false, lock: null, faults: [], notes: [] },
    { id: 'a1', not_phone: true, replica: true, lock: 'mdm', faults: [], notes: [] },
  ] }) + '\n```';
  const v = parseVerdicts(text, ['a1', 'b2']);
  assert.equal(v.length, 1);
  assert.deepEqual(v[0].faults, [{ fault: 'face_id', detail: 'face id off' }]);
  assert.deepEqual(v[0].notes, ['battery health 86%']);
  assert.equal(v[0].not_phone, false);
  assert.equal(v[0].lock, null);
  assert.equal(parseVerdicts(JSON.stringify([{ id: 'b2', lock: 'pwned', faults: [] }]), ['b2'])[0].lock, null);
});

test('verdict row: labels and severity come from the shared list', () => {
  const row = verdictRow({ id: 'a1', not_phone: false, replica: false, lock: null, notes: [],
    faults: [{ fault: 'battery_weak', detail: 'battery 70%' }, { fault: 'back_glass_cracked', detail: 'small crack' }] });
  assert.equal(row.is_defective, true);
  assert.equal(row.defect_severity, 'major');
  assert.deepEqual(row.defect_reasons, ['Weak battery', 'Back glass cracked']);

  const touchId = verdictRow({ id: 'a1', not_phone: false, replica: false, lock: null, notes: [], faults: [{ fault: 'touch_id', detail: 'touch id dead' }] });
  assert.deepEqual(touchId.defect_reasons, ['Touch ID / fingerprint not working']);
  assert.equal(touchId.defect_severity, 'major');

  const other = verdictRow({ id: 'a1', not_phone: false, replica: false, lock: null, notes: [], faults: [{ fault: 'other', detail: 'vibration motor weak' }] });
  assert.deepEqual(other.defect_reasons, ['Vibration motor weak']);

  const bypassed = verdictRow({ id: 'a1', not_phone: false, replica: false, lock: 'bypassed', faults: [], notes: [] });
  assert.equal(bypassed.defect_severity, 'critical');
  assert.equal(bypassed.is_locked, true);
  assert.deepEqual(bypassed.defect_reasons, ['iCloud bypassed (WiFi only)']);

  const carrier = verdictRow({ id: 'a1', not_phone: false, replica: false, lock: 'carrier_locked', faults: [], notes: [] });
  assert.equal(carrier.defect_severity, 'major');

  const clean = verdictRow({ id: 'a1', not_phone: false, replica: false, lock: null, faults: [], notes: ['display replaced'] });
  assert.equal(clean.is_defective, false);
  assert.equal(clean.defect_severity, null);
  assert.deepEqual(clean.defect_reasons, []);
  assert.deepEqual(clean.soft_notes, ['display replaced']);
});

test('the request uses the shared codes', () => {
  const schema = requestBody([ad]).generationConfig.responseJsonSchema;
  const item = schema.properties.results.items.properties;
  assert.ok(item.faults.items.properties.fault.enum.includes('back_glass_cracked'));
  assert.ok(item.lock.enum.includes('bypassed'));
  assert.match(requestBody([ad]).systemInstruction.parts[0].text, /never wont_power_on/);
});

test('graphics cards get their own prompt and fault list', () => {
  const body = requestBody([{ ...ad, category_id: 9021 }], 'gpu');
  assert.match(body.systemInstruction.parts[0].text, /graphics card/);
  const item = body.generationConfig.responseJsonSchema.properties.results.items.properties;
  assert.ok(item.faults.items.properties.fault.enum.includes('artifacts'));
  assert.ok(!item.faults.items.properties.fault.enum.includes('face_id'));
  const v = parseVerdicts(JSON.stringify({ results: [{ id: 'g1', not_phone: false, replica: false, lock: 'mdm',
    faults: [{ fault: 'fan_fault', detail: 'one fan noisy' }, { fault: 'face_id', detail: 'x' }], notes: ['used for mining'] }] }), ['g1'], 'gpu');
  assert.equal(v[0].lock, null);
  assert.deepEqual(v[0].faults, [{ fault: 'fan_fault', detail: 'one fan noisy' }]);
  const row = verdictRow(v[0], 'gpu');
  assert.deepEqual(row.defect_reasons, ['Fan fault']);
  assert.equal(row.defect_severity, 'minor');
});
