// Rule-based defect / lock / replica / non-phone detection on title + description.
// First pass only; the AI check (llm.ts) reads the whole text later and replaces this verdict.
// Faults and locks use the shared list in faults.ts, so both passes label them the same way.

import { FAULTS, type FaultCode, LOCKS, type LockCode } from './faults.ts';

export type Severity = 'minor' | 'major' | 'critical';
export type FlagKind = 'defect' | 'locked' | 'replica' | 'not_phone' | 'soft';

export interface Flag { kind: FlagKind; severity: Severity; reason: string; match: string }

export interface Rule { kind: FlagKind; severity: Severity; reason: string; re: RegExp }

export const r = (kind: FlagKind, severity: Severity, reason: string, re: RegExp): Rule => ({ kind, severity, reason, re });

const f = (code: FaultCode, re: RegExp): Rule => r('defect', FAULTS[code].severity, FAULTS[code].label, re);
const l = (code: LockCode, re: RegExp): Rule => r('locked', LOCKS[code].severity, LOCKS[code].label, re);

// A part of the phone (named before "not working" / "dead" / "issue"), so "Touch ID not working"
// is a Touch ID fault and never "won't turn on".
// "Selfie camera & sound/speaker are not working": other parts may sit between a part and the verb.
export const LIST = String.raw`(?:\s*(?:&|and|,|/|\+)\s*[a-z]+(?:\s[a-z]+)?)*\s*(?:is\s*|are\s*)?`;
export const BAD = String.raw`(?:not\s*working|doesn'?t\s*work|dead|issues?|problems?|faulty|fault|error|off|unavailable|disabled|missing|weak)`;

// Order matters only for readability; all rules are evaluated.
export const PHONE_RULES: Rule[] = [
  // Replica / fake
  r('replica', 'critical', 'replica', /\b(replica|first\s*copy|master\s*copy|1st\s*copy|clone|dummy\s*phone|dummy|a\+\s*copy|aaa\s*(quality|copy|replica)?)\b/i),
  r('replica', 'critical', 'replica', /\bcopy\s*(phone|model|iphone)\b/i),

  // Locks / legal
  l('bypassed', /\b(i\s*cloud\s*)?by\s*pass(ed)?\b|\bhello\s*screen\b/i),
  l('icloud_locked', /\b(i\s*cloud|icloud|activation)\s*(lock|locked|issue|problem|on)\b|\bid\s*lock(ed)?\b/i),
  l('mdm', /\bmdm\b/i),
  l('google_frp', /\b(frp|google\s*(account\s*)?lock(ed)?)\b/i),
  l('carrier_locked', /\b(network|carrier)\s*lock(ed)?\b/i),
  l('blacklisted', /\b(black\s*list(ed)?|imei\s*(issue|problem|block(ed)?|change(d)?)|bad\s*imei)\b/i),

  // The phone itself
  f('wont_power_on', /\b(dead\s*(phone|set|mobile)|(phone|set|device|mobile)\s*(is\s*)?(dead|not\s*working)|not\s*(turning|switching|powering)\s*on|(won'?t|doesn'?t|does\s*not|can'?t)\s*(turn|switch|power)\s*on|no\s*power)\b/i),
  f('board_fault', /\b(board|motherboard|ic)\s*(issue|problem|fault|dead|damage(d)?)\b/i),
  f('for_parts', /\b(for\s*parts|parts\s*only|spare\s*parts\s*only|for\s*spares)\b/i),
  f('boot_loop', /\b(boot\s*loop|restart(ing)?\s*loop|hang\s*on\s*logo|stuck\s*on\s*(the\s*)?(apple\s*)?logo)\b/i),
  f('water_damage', /\bwater\s*(damage(d)?|issue)\b/i),

  // Glass and display
  f('back_glass_cracked', /\b(back|rear)\s*(glass|panel|side|cover)?\s*(is\s*)?(crack(ed)?|broken|shattered|damaged?)\b|\b(crack(ed)?|broken|shattered|damaged?)\s*(back|rear)\s*(glass|panel|side)?\b/i),
  f('screen_cracked', /\b(screen|display|lcd|front\s*glass)\s*(is\s*)?(crack(ed)?|broken|shattered|damage(d)?)\b|\b(crack(ed)?|broken|shattered|damaged?)\s*(screen|display|lcd|front\s*glass)\b/i),
  f('display_fault', /\b(display|screen|lcd)\s*(issue|problem|line(s)?|fault|bleed|spot|dot|patch|shadow|burn)s?\b|\b(dead\s*pixels?|(green|pink|white|black)\s*line|no\s*display|display\s*off|black\s*screen|colou?r\s*patch|screen\s*burn)\b/i),
  f('touch_fault', /\b(touch\s*(issue|problem|not\s*working|fault)|ghost\s*touch)\b/i),

  // Parts
  f('face_id', new RegExp(String.raw`\b(face\s*id|faceid)\s*${LIST}${BAD}|\bno\s*face\s*id\b`, 'i')),
  f('touch_id', new RegExp(String.raw`\b(touch\s*id|finger\s*print|fingerprint)\s*(sensor\s*)?${LIST}${BAD}|\bno\s*(touch\s*id|finger\s*print)\b`, 'i')),
  f('front_camera', new RegExp(String.raw`\b(front|selfie|selfy)\s*(camera|cam)\s*${LIST}(${BAD}|crack(ed)?|broken|shak(e|ing))`, 'i')),
  f('rear_camera', new RegExp(String.raw`(?<!(front|selfie|selfy)\s*)\b((back|rear|main)\s*)?(camera|cam|lens)\s*${LIST}(${BAD}|crack(ed)?|broken|shak(e|ing)|blur(ry)?)`, 'i')),
  f('speaker_mic', new RegExp(String.raw`\b(speaker|mic|microphone|ear\s*piece|earpiece|sound|audio)\s*${LIST}${BAD}`, 'i')),
  f('sim_network', new RegExp(String.raw`\b(no\s*(network|signal|service|sim)|(network|signal|sim(\s*card)?(\s*slot)?)\s*(is\s*)?${BAD}|wi-?fi\s*only|only\s*wi-?fi|use\s*(with|through|on|via)\s*wi-?fi)\b`, 'i')),
  f('wifi_bluetooth', new RegExp(String.raw`\b(wi-?fi|bluetooth)\s*${LIST}${BAD}`, 'i')),
  f('charging', /\b(not\s*charging|charging\s*(port\s*)?(issue|problem|fault|not\s*working))\b/i),
  f('battery_weak', /\b(battery\s*(issue|problem|weak|service|drain(ing)?)|weak\s*battery|service\s*battery|battery\s*health\s*(low|bad))\b/i),
  f('buttons', new RegExp(String.raw`\b(power|volume|home|side)\s*button\s*${LIST}${BAD}`, 'i')),
  f('touch_fault', /\b(touch\s*screen|touchscreen)\s*(issue|problem|not\s*working|fault)\b/i),
  r('defect', 'major', 'Has an unspecified issue', /\b(small|minor|little|slight|some)\s+(issue|problem|fault)s?\b|\bhas\s+(an?\s+)?(issue|problem|fault)s?\b|\b(needs?\s*(repair|fix)|repair\s*(needed|required)|to\s*be\s*repaired)\b/i),

  // Not a phone for sale (title-only: shop blurbs say "Looking for the best deals?")
  r('not_phone', 'critical', 'wanted / looking for', /\b(wanted|looking\s*for|want\s*to\s*buy)\b/i),
  r('not_phone', 'critical', 'exchange only', /\bexchange\s*only\b/i),
  r('not_phone', 'critical', 'accessory', /^\s*(back\s*cover|case|cover|charger|tempered\s*glass|screen\s*protector|battery|display|lcd)\b/i),

  // Soft notes (not defects): replaced parts, no bill/box
  r('soft', 'minor', 'parts replaced', /\b(display|screen|battery|back\s*glass|housing)\s*(replaced|changed|replacement)\b/i),
  r('soft', 'minor', 'no bill / box', /\b(no|without)\s*(bill|box|receipt)\b/i),
];

// Phrases that negate a defect match ("no issues", "issue free", "zero problems").
const NEGATIONS = /\b(no|zero|without|any|0)\s*(issues?|problems?|faults?|scratch(es)?|repairs?)\b|\b(issue|problem|fault)s?\s*free\b|\bnever\s*(repaired|opened)\b/gi;

export function detectFlags(title: string, description = '', rules: Rule[] = PHONE_RULES): Flag[] {
  const text = `${title}\n${description}`.replace(NEGATIONS, ' ');
  const flags: Flag[] = [];
  const seen = new Set<string>();
  const titleOnly = title.replace(NEGATIONS, ' ');
  for (const rule of rules) {
    const m = (rule.kind === 'not_phone' ? titleOnly : text).match(rule.re);
    if (!m) continue;
    const key = `${rule.kind}:${rule.reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    flags.push({ kind: rule.kind, severity: rule.severity, reason: rule.reason, match: m[0].trim() });
  }
  // A generic "issue" match adds nothing if a specific defect was already found.
  const specific = flags.some(f => f.kind === 'defect' && f.reason !== 'Has an unspecified issue');
  return specific ? flags.filter(f => f.reason !== 'Has an unspecified issue') : flags;
}

export interface Classification {
  defective: boolean; // goes to the Damaged tab
  locked: boolean;
  replica: boolean;
  notPhone: boolean;
  severity: Severity | null; // worst defect severity
  reasons: string[];
  softNotes: string[];
}

const RANK: Record<Severity, number> = { minor: 1, major: 2, critical: 3 };

export function classify(title: string, description = '', rules: Rule[] = PHONE_RULES): Classification {
  const flags = detectFlags(title, description, rules);
  const hard = flags.filter(f => f.kind === 'defect' || f.kind === 'locked');
  let severity: Severity | null = null;
  for (const f of hard) if (!severity || RANK[f.severity] > RANK[severity]) severity = f.severity;
  return {
    defective: hard.length > 0,
    locked: flags.some(f => f.kind === 'locked'),
    replica: flags.some(f => f.kind === 'replica'),
    notPhone: flags.some(f => f.kind === 'not_phone'),
    severity,
    reasons: flags.filter(f => f.kind !== 'soft').map(f => f.reason),
    softNotes: flags.filter(f => f.kind === 'soft').map(f => f.reason),
  };
}

/** True if the ad may be used when computing the clean median. */
export function isClean(c: Classification): boolean {
  return !c.defective && !c.replica && !c.notPhone;
}
