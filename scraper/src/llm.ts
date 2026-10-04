// M6: second opinion on an ad's title + description from Gemini (free tier). Keyword rules
// (defects.ts) miss Singlish/Sinhala wording and trip over negations; the model reads the
// whole text. Its verdict replaces the keyword one for that exact title + description.
// Pure functions here (request body, parsing); the Edge Function `llm-check` does the I/O.

import type { Severity } from './defects.ts';
import { FAULT_CODES, FAULTS, type FaultCode, GPU_FAULT_CODES, GPU_FAULTS, type GpuFaultCode, LOCK_CODES, LOCKS, type LockCode } from './faults.ts';

export interface LlmAd {
  id: string;
  category_id?: number;      // 2003 phones (default), 9021 graphics cards
  title: string;
  description: string | null;
  condition: string | null;
  price_lkr: number | null;
}

export interface Fault { fault: FaultCode | GpuFaultCode; detail: string }

export type AdKind = 'phone' | 'gpu';
export const kindOf = (ad: { category_id?: number | null }): AdKind => (ad.category_id === 9021 ? 'gpu' : 'phone');

export interface Verdict {
  id: string;
  not_phone: boolean;      // wanted ad, accessory, exchange only, several phones
  replica: boolean;        // copy / clone / dummy
  lock: LockCode | null;   // iCloud, bypassed, MDM, FRP, carrier, blacklisted
  faults: Fault[];         // what doesn't work or is damaged now
  notes: string[];         // not faults: replaced parts, no box, warranty left, battery health %
}

const faultList = FAULT_CODES.map(c => `  ${c}: ${FAULTS[c].label}`).join('\n');
const lockList = LOCK_CODES.map(c => `  ${c}: ${LOCKS[c].label}`).join('\n');

export const SYSTEM_PROMPT = `You check used-phone ads from ikman.lk (Sri Lanka) for a buyer hunting below-market deals.
Ads are in English, Sinhala or Singlish (Sinhala in Latin letters, e.g. "aulak na" = no problem, "wada karanne na" = not working, "kadila" = broken, "maru" = exchange).
For each ad decide, from the title and description only:
- not_phone: true ONLY if nothing is being sold as a working phone: a "wanted"/buying ad, an accessory or spare part only, exchange only (no cash price), rental or repair service. Shop stock ads ("colours available", several storage options or prices, "exchange possible", warranty offers) ARE phones for sale: not_phone false.
- replica: true if it is a copy, clone, master copy, first copy, dummy or fake.
- lock: one of these, or null:
${lockList}
  "bypassed" = iCloud/activation bypass or "hello screen" bypass (usually WiFi only, no SIM, can't update or reset). A phone whose SIM slot simply doesn't work is NOT bypassed: that is the fault sim_network.
- faults: each thing that is broken or not working NOW, as one of these codes:
${faultList}
  Pick the part that is actually affected. wont_power_on ONLY when the whole phone is dead or won't switch on; "Touch ID not working", "camera not working" or "SIM not working" are faults of that part, never wont_power_on.
  back_glass_cracked is the back of the phone; screen_cracked is the front screen/display. If the ad says only "glass cracked" and doesn't say which, use screen_cracked only if the screen/display is mentioned, else back_glass_cracked if the back is mentioned, else other.
  For each fault add "detail": 2-6 English words in the seller's terms (e.g. "small crack top left", "green line on display"); for "other" it names the problem.
- notes: condition facts a buyer would want that are not faults: battery health %, replaced parts ("display replaced", "battery replaced", "housing replaced"), "no box", "no bill", warranty left. A replaced part that works is a note, NEVER a fault. Never repeat specs (storage, RAM, model, colour, "brand new", "used"). Short English, max 3; empty if none.
Negations matter: "no issues", "aulak na", "100% working", "never repaired", "Face ID working" mean no fault. Shop boilerplate ("we also repair phones", "screen replacement available") is not a fault of this phone.
Do not guess: if the text doesn't say it, it is not a fault. Return one result per ad, same ids.`;

export const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          not_phone: { type: 'boolean' },
          replica: { type: 'boolean' },
          lock: { type: ['string', 'null'], enum: [...LOCK_CODES, null] },
          faults: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                fault: { type: 'string', enum: FAULT_CODES },
                detail: { type: 'string' },
              },
              required: ['fault', 'detail'],
            },
          },
          notes: { type: 'array', items: { type: 'string' } },
        },
        required: ['id', 'not_phone', 'replica', 'lock', 'faults', 'notes'],
      },
    },
  },
  required: ['results'],
};

const gpuFaultList = GPU_FAULT_CODES.map(c => `  ${c}: ${GPU_FAULTS[c].label}`).join('\n');

export const GPU_PROMPT = `You check used graphics card (GPU / "VGA card") ads from ikman.lk (Sri Lanka) for a buyer hunting below-market deals.
Ads are in English, Sinhala or Singlish (Sinhala in Latin letters, e.g. "aulak na" = no problem, "wada karanne na" = not working).
For each ad decide, from the title and description only:
- not_phone: true if the ad is NOT one graphics card for sale: several different cards in one ad, a whole PC or other parts, a monitor, cable, adapter or accessory, a "wanted"/buying ad, or exchange only.
- replica: true if the card is fake or rebranded (e.g. a GT 730 sold as a GTX 1050 Ti).
- lock: always null.
- faults: each thing wrong with the card NOW, as one of these codes:
${gpuFaultList}
  no_output ONLY when the card itself gives no display / isn't detected / is dead; a fan that doesn't spin is fan_fault, never no_output.
  For each fault add "detail": 2-6 English words in the seller's terms; for "other" it names the problem.
- notes: facts a buyer wants that are not faults: "used for mining", "repaired before", "repasted", warranty left, "no box". Max 3; empty if none.
Negations matter: "no issues", "100% working", "never mined" mean no fault or note. Shop boilerplate is not a fault of this card.
Do not guess: if the text doesn't say it, it is not a fault. Return one result per ad, same ids.`;

/** Same answer shape as phones; only the fault codes differ. */
export function responseSchema(kind: AdKind) {
  if (kind === 'phone') return RESPONSE_SCHEMA;
  const item = RESPONSE_SCHEMA.properties.results.items;
  return {
    ...RESPONSE_SCHEMA,
    properties: { results: { ...RESPONSE_SCHEMA.properties.results, items: { ...item, properties: {
      ...item.properties,
      lock: { type: 'null' },
      faults: { ...item.properties.faults, items: { ...item.properties.faults.items, properties: {
        fault: { type: 'string', enum: GPU_FAULT_CODES }, detail: { type: 'string' } } } },
    } } } },
  };
}

const MAX_DESC = 1500; // characters per ad; long shop blurbs add cost, not signal

export function adsPrompt(ads: LlmAd[]): string {
  return ads.map(a => [
    `### id: ${a.id}`,
    `title: ${a.title}`,
    `listed condition: ${a.condition ?? 'unknown'}${a.price_lkr ? ` · price: Rs ${a.price_lkr}` : ''}`,
    `description: ${(a.description ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_DESC) || '(none)'}`,
  ].join('\n')).join('\n\n');
}

/** Body for POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent */
export function requestBody(ads: LlmAd[], kind: AdKind = 'phone') {
  return {
    systemInstruction: { parts: [{ text: kind === 'gpu' ? GPU_PROMPT : SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: adsPrompt(ads) }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseJsonSchema: responseSchema(kind),
    },
  };
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const faultTable = (kind: AdKind): Record<string, { label: string; severity: Severity }> => (kind === 'gpu' ? GPU_FAULTS : FAULTS);
const isLock = (v: unknown): v is LockCode => typeof v === 'string' && v in LOCKS;

/** Model reply text → verdicts for the asked ids only (unknown ids, codes and junk are dropped). */
export function parseVerdicts(text: string, ids: string[], kind: AdKind = 'phone'): Verdict[] {
  const table = faultTable(kind);
  const json = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));
  const list: unknown[] = Array.isArray(json) ? json : Array.isArray(json?.results) ? json.results : [];
  const want = new Set(ids);
  const out = new Map<string, Verdict>();
  for (const item of list) {
    const v = item as Record<string, unknown>;
    const id = String(v?.id ?? '');
    if (!want.has(id) || out.has(id)) continue;
    const seen = new Set<string>();
    const faults = (Array.isArray(v.faults) ? v.faults : [])
      .map(f => f as Record<string, unknown>)
      .filter(f => typeof f?.fault === 'string' && f.fault in table)
      .map(f => ({ fault: f.fault as Fault['fault'], detail: str(f.detail, 60) }))
      .filter(f => (f.fault === 'other' ? f.detail : !seen.has(f.fault)) && seen.add(f.fault))
      .slice(0, 6);
    out.set(id, {
      id,
      not_phone: v.not_phone === true,
      replica: v.replica === true,
      lock: kind === 'phone' && isLock(v.lock) ? v.lock : null,
      faults,
      notes: (Array.isArray(v.notes) ? v.notes : []).map(n => str(n, 60)).filter(Boolean).slice(0, 3),
    });
  }
  return [...out.values()];
}

const RANK: Record<Severity, number> = { minor: 1, major: 2, critical: 3 };

/** Shown label of a fault: the shared label; "other" uses the model's words. */
export function faultLabel(f: Fault, kind: AdKind = 'phone'): string {
  const table = faultTable(kind);
  if (f.fault !== 'other') return table[f.fault].label;
  const d = f.detail.replace(/[^\p{L}\p{N} /&'-]/gu, '').trim();
  return d ? d.charAt(0).toUpperCase() + d.slice(1) : table.other.label;
}

/** Verdict → the listing columns the keyword pass would have set. */
export function verdictRow(v: Verdict, kind: AdKind = 'phone') {
  const table = faultTable(kind);
  const reasons = v.faults.map(f => faultLabel(f, kind));
  let severity: Severity | null = null;
  for (const f of v.faults) {
    const s = table[f.fault].severity;
    if (!severity || RANK[s] > RANK[severity]) severity = s;
  }
  if (v.lock) {
    reasons.unshift(LOCKS[v.lock].label);
    const s = LOCKS[v.lock].severity;
    if (!severity || RANK[s] > RANK[severity]) severity = s;
  }
  return {
    id: v.id,
    is_defective: v.faults.length > 0 || !!v.lock,
    is_locked: !!v.lock,
    is_replica: v.replica,
    is_not_phone: v.not_phone,
    defect_severity: severity,
    defect_reasons: [...new Set([...(v.replica ? [kind === 'gpu' ? 'fake / rebranded card' : 'replica'] : []),
      ...(v.not_phone ? [kind === 'gpu' ? 'not one card for sale' : 'not a phone for sale'] : []), ...reasons])],
    soft_notes: v.notes,
    llm_result: v,
  };
}
