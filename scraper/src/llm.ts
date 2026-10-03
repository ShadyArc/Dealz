// M6: second opinion on an ad's title + description from Gemini (free tier). Keyword rules
// (defects.ts) miss Singlish/Sinhala wording and trip over negations; the model reads the
// whole text. Its verdict replaces the keyword one for that exact title + description.
// Pure functions here (request body, parsing); the Edge Function `llm-check` does the I/O.

import type { Severity } from './defects.ts';

export interface LlmAd {
  id: string;
  title: string;
  description: string | null;
  condition: string | null;
  price_lkr: number | null;
}

export interface Fault { reason: string; severity: Severity }

export interface Verdict {
  id: string;
  not_phone: boolean;      // wanted ad, accessory, exchange only, several phones
  replica: boolean;        // copy / clone / dummy
  locked: boolean;         // iCloud, FRP, MDM, network locked, blacklisted IMEI
  faults: Fault[];         // what doesn't work or is damaged now
  notes: string[];         // not faults: replaced parts, no box, warranty left, battery health %
}

export const SYSTEM_PROMPT = `You check used-phone ads from ikman.lk (Sri Lanka) for a buyer hunting below-market deals.
Ads are in English, Sinhala or Singlish (Sinhala in Latin letters, e.g. "aulak na" = no problem, "wada karanne na" = not working, "kadila" = broken, "maru" = exchange).
For each ad decide, from the title and description only:
- not_phone: true ONLY if nothing is being sold as a working phone: a "wanted"/buying ad, an accessory or spare part only, exchange only (no cash price), rental or repair service. Shop stock ads ("colours available", several storage options or prices, "exchange possible", warranty offers) ARE phones for sale: not_phone false.
- replica: true if it is a copy, clone, master copy, first copy, dummy or fake.
- locked: true if iCloud/activation locked, FRP/Google locked, MDM, network/carrier locked, or blacklisted/IMEI problem.
- faults: things that are broken or not working NOW. Severity:
  critical = dead, won't power on, board/IC fault, boot loop, for parts only;
  major = cracked or broken screen/back glass, display lines/spots/no display, touch fault, Face ID/Touch ID not working, camera not working, no network/SIM, not charging, water damaged, speaker/mic not working, "has an issue" with no detail;
  minor = weak battery or battery service message, a button not working, small scratches/dents only if the seller calls them damage.
  Use a short English reason (2-5 words), e.g. "cracked back glass", "Face ID not working".
- notes: condition facts a buyer would want that are not faults: battery health %, replaced parts ("display replaced"), "no box", "no bill", warranty left. Never repeat specs (storage, RAM, model, colour, "brand new", "used"). Short English, max 3; empty if none.
Negations matter: "no issues", "aulak na", "100% working", "never repaired" mean no fault. Shop boilerplate ("we also repair phones", "screen replacement available") is not a fault of this phone.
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
          locked: { type: 'boolean' },
          faults: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                reason: { type: 'string' },
                severity: { type: 'string', enum: ['minor', 'major', 'critical'] },
              },
              required: ['reason', 'severity'],
            },
          },
          notes: { type: 'array', items: { type: 'string' } },
        },
        required: ['id', 'not_phone', 'replica', 'locked', 'faults', 'notes'],
      },
    },
  },
  required: ['results'],
} as const;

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
export function requestBody(ads: LlmAd[]) {
  return {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: adsPrompt(ads) }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseJsonSchema: RESPONSE_SCHEMA,
    },
  };
}

const SEVERITIES = new Set(['minor', 'major', 'critical']);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Model reply text → verdicts for the asked ids only (unknown ids and junk are dropped). */
export function parseVerdicts(text: string, ids: string[]): Verdict[] {
  const json = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));
  const list: unknown[] = Array.isArray(json) ? json : Array.isArray(json?.results) ? json.results : [];
  const want = new Set(ids);
  const out = new Map<string, Verdict>();
  for (const item of list) {
    const v = item as Record<string, unknown>;
    const id = String(v?.id ?? '');
    if (!want.has(id) || out.has(id)) continue;
    const faults = (Array.isArray(v.faults) ? v.faults : [])
      .map(f => f as Record<string, unknown>)
      .filter(f => SEVERITIES.has(String(f?.severity)) && str(f?.reason, 60))
      .map(f => ({ reason: str(f.reason, 60), severity: f.severity as Severity }))
      .slice(0, 6);
    out.set(id, {
      id,
      not_phone: v.not_phone === true,
      replica: v.replica === true,
      locked: v.locked === true,
      faults,
      notes: (Array.isArray(v.notes) ? v.notes : []).map(n => str(n, 60)).filter(Boolean).slice(0, 3),
    });
  }
  return [...out.values()];
}

const RANK: Record<Severity, number> = { minor: 1, major: 2, critical: 3 };

/** Verdict → the listing columns the keyword pass would have set. */
export function verdictRow(v: Verdict) {
  const reasons = v.faults.map(f => f.reason);
  let severity: Severity | null = null;
  for (const f of v.faults) if (!severity || RANK[f.severity] > RANK[severity]) severity = f.severity;
  if (v.locked) {
    reasons.unshift('locked');
    severity = 'critical';
  }
  return {
    id: v.id,
    is_defective: v.faults.length > 0 || v.locked,
    is_locked: v.locked,
    is_replica: v.replica,
    is_not_phone: v.not_phone,
    defect_severity: severity,
    defect_reasons: [...(v.replica ? ['replica'] : []), ...(v.not_phone ? ['not a phone for sale'] : []), ...reasons],
    soft_notes: v.notes,
    llm_result: v,
  };
}
