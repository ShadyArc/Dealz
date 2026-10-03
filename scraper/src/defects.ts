// Rule-based defect / lock / replica / non-phone detection on title + description.
// First pass only; an LLM pass on candidate deals is planned (M6) for messy
// Sinhala/Singlish text.

export type Severity = 'minor' | 'major' | 'critical';
export type FlagKind = 'defect' | 'locked' | 'replica' | 'not_phone' | 'soft';

export interface Flag { kind: FlagKind; severity: Severity; reason: string; match: string }

interface Rule { kind: FlagKind; severity: Severity; reason: string; re: RegExp }

const r = (kind: FlagKind, severity: Severity, reason: string, re: RegExp): Rule => ({ kind, severity, reason, re });

// Order matters only for readability; all rules are evaluated.
const RULES: Rule[] = [
  // Replica / fake
  r('replica', 'critical', 'replica', /\b(replica|first\s*copy|master\s*copy|1st\s*copy|clone|dummy\s*phone|dummy|a\+\s*copy|aaa\s*(quality|copy|replica)?)\b/i),
  r('replica', 'critical', 'replica', /\bcopy\s*(phone|model|iphone)\b/i),

  // Locks / legal
  r('locked', 'critical', 'iCloud / activation locked', /\b(i\s*cloud|icloud|activation)\s*(lock|locked|issue|problem|on)\b/i),
  r('locked', 'critical', 'iCloud / activation locked', /\bid\s*lock(ed)?\b/i),
  r('locked', 'critical', 'MDM locked', /\bmdm\b/i),
  r('locked', 'critical', 'FRP / Google locked', /\b(frp|google\s*(account\s*)?lock(ed)?)\b/i),
  r('locked', 'major', 'network locked', /\b(network|carrier|sim)\s*lock(ed)?\b/i),
  r('locked', 'critical', 'blacklisted / IMEI issue', /\b(black\s*list(ed)?|imei\s*(issue|problem|block(ed)?|change(d)?)|bad\s*imei)\b/i),

  // Hard defects
  r('defect', 'critical', 'dead / not working', /\b(dead\s*(phone|set|board)?|not\s*(working|turning\s*on|power(ing)?\s*on)|no\s*power|won'?t\s*turn\s*on)\b/i),
  r('defect', 'critical', 'board issue', /\b(board|motherboard|ic)\s*(issue|problem|fault|dead|damage(d)?)\b/i),
  r('defect', 'critical', 'for parts', /\b(for\s*parts|parts\s*only|spare\s*parts\s*only|for\s*spares)\b/i),
  r('defect', 'critical', 'boot loop', /\b(boot\s*loop|hang\s*on\s*logo|stuck\s*on\s*logo)\b/i),
  r('defect', 'major', 'water damage', /\bwater\s*(damage(d)?|issue)\b/i),
  r('defect', 'major', 'screen damage', /\b(crack(ed)?|broken|shattered|damaged?)\s*(screen|display|glass|back|lcd|panel)\b/i),
  r('defect', 'major', 'screen damage', /\b(screen|display|glass|lcd)\s*(crack(ed)?|broken|damage(d)?)\b/i),
  r('defect', 'major', 'display issue', /\b(display|screen|lcd)\s*(issue|problem|line(s)?|fault|bleed|spot|dot)s?\b/i),
  r('defect', 'major', 'display issue', /\b(dead\s*pixels?|green\s*line|pink\s*line|no\s*display|display\s*off|black\s*screen)\b/i),
  r('defect', 'major', 'touch issue', /\b(touch\s*(issue|problem|not\s*working|fault)|ghost\s*touch)\b/i),
  r('defect', 'major', 'Face ID / Touch ID issue', /\b(face\s*id|faceid|touch\s*id|finger\s*print)\s*(not\s*working|issue|problem|off|missing|unavailable|disabled)\b/i),
  r('defect', 'major', 'no Face ID', /\bno\s*face\s*id\b/i),
  r('defect', 'major', 'charging issue', /\b(not\s*charging|charging\s*(issue|problem|port\s*issue|fault))\b/i),
  r('defect', 'major', 'network / SIM issue', /\b(no\s*(network|signal|service)|network\s*(issue|problem)|sim\s*(issue|problem|not\s*working))\b/i),
  r('defect', 'major', 'camera issue', /\b(camera|lens)\s*(issue|problem|not\s*working|fault|crack(ed)?|broken)\b/i),
  r('defect', 'major', 'speaker / mic issue', /\b(speaker|mic|microphone|ear\s*piece|earpiece|sound)\s*(issue|problem|not\s*working|fault)\b/i),
  r('defect', 'major', 'repair needed', /\b(needs?\s*(repair|fix)|repair\s*(needed|required)|to\s*be\s*repaired)\b/i),
  r('defect', 'minor', 'battery issue', /\b(battery\s*(issue|problem|weak|service|drain(ing)?)|weak\s*battery|service\s*battery|battery\s*health\s*(low|bad))\b/i),
  r('defect', 'minor', 'button issue', /\b(power|volume|home)\s*button\s*(issue|problem|not\s*working)\b/i),
  r('defect', 'major', 'has issues (unspecified)', /\b(small|minor|little|slight|some)\s+(issue|problem|fault)s?\b|\bhas\s+(an?\s+)?(issue|problem|fault)s?\b/i),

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

export function detectFlags(title: string, description = ''): Flag[] {
  const text = `${title}\n${description}`.replace(NEGATIONS, ' ');
  const flags: Flag[] = [];
  const seen = new Set<string>();
  const titleOnly = title.replace(NEGATIONS, ' ');
  for (const rule of RULES) {
    const m = (rule.kind === 'not_phone' ? titleOnly : text).match(rule.re);
    if (!m) continue;
    const key = `${rule.kind}:${rule.reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    flags.push({ kind: rule.kind, severity: rule.severity, reason: rule.reason, match: m[0].trim() });
  }
  // A generic "issue" match adds nothing if a specific defect was already found.
  const specific = flags.some(f => f.kind === 'defect' && f.reason !== 'has issues (unspecified)');
  return specific ? flags.filter(f => f.reason !== 'has issues (unspecified)') : flags;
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

export function classify(title: string, description = ''): Classification {
  const flags = detectFlags(title, description);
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
