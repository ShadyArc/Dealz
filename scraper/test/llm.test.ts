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

test('parse keeps asked ids only, drops junk, tolerates code fences', () => {
  const text = '```json\n' + JSON.stringify({ results: [
    { id: 'a1', not_phone: false, replica: false, locked: false,
      faults: [{ reason: 'Face ID not working', severity: 'major' }, { reason: 'x', severity: 'bad' }], notes: ['battery health 86%'] },
    { id: 'zz', not_phone: true, replica: false, locked: false, faults: [], notes: [] },
    { id: 'a1', not_phone: true, replica: true, locked: true, faults: [], notes: [] },
  ] }) + '\n```';
  const v = parseVerdicts(text, ['a1', 'b2']);
  assert.equal(v.length, 1);
  assert.deepEqual(v[0].faults, [{ reason: 'Face ID not working', severity: 'major' }]);
  assert.deepEqual(v[0].notes, ['battery health 86%']);
  assert.equal(v[0].not_phone, false);
});

test('verdict row: worst severity, lock is critical, clean ad clears flags', () => {
  const row = verdictRow({ id: 'a1', not_phone: false, replica: false, locked: false,
    faults: [{ reason: 'weak battery', severity: 'minor' }, { reason: 'cracked back glass', severity: 'major' }], notes: [] });
  assert.equal(row.is_defective, true);
  assert.equal(row.defect_severity, 'major');
  assert.deepEqual(row.defect_reasons, ['weak battery', 'cracked back glass']);

  const locked = verdictRow({ id: 'a1', not_phone: false, replica: false, locked: true, faults: [], notes: [] });
  assert.equal(locked.defect_severity, 'critical');
  assert.equal(locked.is_locked, true);

  const clean = verdictRow({ id: 'a1', not_phone: false, replica: false, locked: false, faults: [], notes: ['no box'] });
  assert.equal(clean.is_defective, false);
  assert.equal(clean.defect_severity, null);
  assert.deepEqual(clean.defect_reasons, []);
  assert.deepEqual(clean.soft_notes, ['no box']);
});
