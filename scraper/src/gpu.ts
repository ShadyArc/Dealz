// Graphics cards from ikman's VGA Cards section (Computer Accessories > VGA Cards).
// A card is identified by its chip and memory ("RTX 3060 12GB"), not the board maker: an ASUS,
// MSI or Zotac RTX 3060 12GB are priced together. The chip maker is the "brand" (nvidia / amd /
// intel), the chip the "model", the memory the "storage" of the shared product key.

import { BAD, classify, LIST, r, type Rule } from './defects.ts';
import { GPU_FAULTS, type GpuFaultCode } from './faults.ts';

/** Our category id for graphics cards (ikman's 902 is all of Computer Accessories). */
export const GPU_CATEGORY = 9021;

/** Memory sizes (GB) each chip was sold with; the first is used when an ad doesn't say. */
const NVIDIA: Record<string, number[]> = {
  'GT 210': [1], 'GT 430': [1], 'GT 440': [1], 'GT 520': [1], 'GT 530': [1], 'GT 610': [1, 2], 'GT 630': [2, 1], 'GT 640': [2],
  'GT 705': [1], 'GT 740': [2], 'GTX 660 Ti': [2], 'GTX 670': [2], 'GTX 680': [2], 'GTX 780': [3], 'GTX 780 Ti': [3], 'GTX 760 Ti': [2], 'GTX 460': [1, 2],
  'GT 710': [2, 1], 'GT 730': [2, 1, 4], 'GT 1030': [2], 'GTS 450': [1], 'GTX 550 Ti': [1], 'GTX 560': [1], 'GTX 560 Ti': [1],
  'GTX 650': [1, 2], 'GTX 650 Ti': [1, 2], 'GTX 660': [2], 'GTX 750': [1, 2], 'GTX 750 Ti': [2, 4], 'GTX 760': [2, 4],
  'GTX 770': [2, 4], 'GTX 950': [2], 'GTX 960': [2, 4], 'GTX 970': [4], 'GTX 980': [4], 'GTX 980 Ti': [6],
  'GTX 1050': [2, 3], 'GTX 1050 Ti': [4], 'GTX 1060': [3, 6], 'GTX 1070': [8], 'GTX 1070 Ti': [8], 'GTX 1080': [8], 'GTX 1080 Ti': [11],
  'GTX 1630': [4], 'GTX 1650': [4], 'GTX 1650 Super': [4], 'GTX 1660': [6], 'GTX 1660 Super': [6], 'GTX 1660 Ti': [6],
  'RTX 2060': [6, 12], 'RTX 2060 Super': [8], 'RTX 2070': [8], 'RTX 2070 Super': [8], 'RTX 2080': [8], 'RTX 2080 Super': [8], 'RTX 2080 Ti': [11],
  'RTX 3050': [8, 6], 'RTX 3060': [12, 8], 'RTX 3060 Ti': [8], 'RTX 3070': [8], 'RTX 3070 Ti': [8], 'RTX 3080': [10, 12], 'RTX 3080 Ti': [12],
  'RTX 3090': [24], 'RTX 3090 Ti': [24], 'RTX 4060': [8], 'RTX 4060 Ti': [8, 16], 'RTX 4070': [12], 'RTX 4070 Super': [12],
  'RTX 4070 Ti': [12], 'RTX 4070 Ti Super': [16], 'RTX 4080': [16], 'RTX 4080 Super': [16], 'RTX 4090': [24],
  'RTX 5050': [8], 'RTX 5060': [8], 'RTX 5060 Ti': [16, 8], 'RTX 5070': [12], 'RTX 5070 Ti': [16], 'RTX 5080': [16], 'RTX 5090': [32],
};
const AMD: Record<string, number[]> = {
  'HD 5450': [1], 'HD 5850': [1], 'HD 6450': [1], 'HD 6570': [1], 'HD 6670': [1], 'HD 6770': [1], 'HD 7750': [1], 'HD 7770': [1],
  'HD 7850': [2], 'HD 7870': [2], 'R7 260': [2], 'R7 260X': [2], 'R7 360': [2], 'R7 370': [2, 4],
  'R7 240': [2, 4], 'R7 250': [2, 1], 'R9 270': [2], 'R9 270X': [2, 4], 'R9 280': [3], 'R9 280X': [3], 'R9 290': [4], 'R9 290X': [4],
  'R9 380': [2, 4], 'R9 380X': [4], 'R9 390': [8], 'R9 390X': [8],
  'RX 460': [2, 4], 'RX 470': [4, 8], 'RX 480': [8, 4], 'RX 550': [2, 4], 'RX 560': [4, 2], 'RX 570': [4, 8], 'RX 580': [8, 4], 'RX 590': [8],
  'RX Vega 56': [8], 'RX Vega 64': [8], 'RX 5500 XT': [4, 8], 'RX 5600 XT': [6], 'RX 5700': [8], 'RX 5700 XT': [8],
  'RX 6400': [4], 'RX 6500 XT': [4, 8], 'RX 6600': [8], 'RX 6600 XT': [8], 'RX 6650 XT': [8], 'RX 6700': [10], 'RX 6700 XT': [12], 'RX 6750 XT': [12],
  'RX 6800': [16], 'RX 6800 XT': [16], 'RX 6900 XT': [16], 'RX 6950 XT': [16],
  'RX 7600': [8], 'RX 7600 XT': [16], 'RX 7700 XT': [12], 'RX 7800 XT': [16], 'RX 7900 GRE': [16], 'RX 7900 XT': [20], 'RX 7900 XTX': [24],
  'RX 9060 XT': [16, 8], 'RX 9070': [16], 'RX 9070 XT': [16],
};
const INTEL: Record<string, number[]> = {
  'Arc A310': [4], 'Arc A380': [6], 'Arc A580': [8], 'Arc A750': [8], 'Arc A770': [16, 8], 'Arc B570': [10], 'Arc B580': [12],
};

const VENDORS = [
  { key: 'nvidia', label: 'NVIDIA', chips: NVIDIA },
  { key: 'amd', label: 'AMD', chips: AMD },
  { key: 'intel', label: 'Intel', chips: INTEL },
] as const;

export interface GpuIdentity {
  brand: string | null;        // chip maker: nvidia / amd / intel
  brandLabel: string | null;
  model: string | null;        // "rtx-3060-ti"
  modelLabel: string | null;   // "RTX 3060 Ti"
  vramGb: number | null;
  /** several different cards in one ad: not one product */
  multi: boolean;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const suffix = (s: string | undefined) => (s ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
  .replace(/^ti super$/, ' Ti Super').replace(/^ti$/, ' Ti').replace(/^super$/, ' Super').replace(/^xtx$/, ' XTX').replace(/^xt$/, ' XT').replace(/^gre$/, ' GRE').replace(/^x$/, 'X');

/** All chips named in a text, as table labels ("RTX 3060 Ti"). */
export function gpuChips(text: string): string[] {
  const t = ` ${text.normalize('NFKC').toLowerCase().replace(/[™®©]/g, ' ').replace(/[‐-―_]/g, '-').replace(/geforce|radeon/g, ' ')} `;
  const found: string[] = [];
  const add = (label: string) => { if (!found.includes(label)) found.push(label); };
  // NVIDIA with a prefix: "RTX 3060 Ti", "GTX1660 Super", "GT 730"
  for (const m of t.matchAll(/\b(rtx|gtx|gts|gt)\s*-?\s*(\d{3,4})\s*(ti\s*super|ti|super)?(?![a-z0-9])/g)) {
    const label = `${m[1].toUpperCase()} ${m[2]}${suffix(m[3])}`;
    if (NVIDIA[label]) add(label);
    else { const alt = nvidiaByNumber(m[2], m[3]); if (alt) add(alt); }
  }
  // AMD: "RX 580", "RX6700XT", "RX 7900 XTX", "R9 280X", "Vega 56"
  for (const m of t.matchAll(/\brx\s*-?\s*(\d{3,4})\s*(xtx|xt|gre)?(?![0-9]|t\b)/g)) {
    const label = `RX ${m[1]}${suffix(m[2])}`;
    if (AMD[label]) add(label);
  }
  for (const m of t.matchAll(/\br([79])\s*-?\s*(\d{3})(x)?(?![a-z0-9])/g)) {
    const label = `R${m[1]} ${m[2]}${m[3] ? 'X' : ''}`;
    if (AMD[label]) add(label);
  }
  for (const m of t.matchAll(/\bvega\s*(56|64)\b/g)) add(`RX Vega ${m[1]}`);
  for (const m of t.matchAll(/\bhd\s*-?\s*(\d{4})(?![0-9])/g)) { const label = `HD ${m[1]}`; if (AMD[label]) add(label); }
  // Intel Arc
  for (const m of t.matchAll(/\barc\s*([ab]\d{3})\b/g)) { const label = `Arc ${m[1].toUpperCase()}`; if (INTEL[label]) add(label); }
  // A bare NVIDIA number: the chip when none was named with a prefix ("MSI 1660", "Asus Strix 970 4GB"),
  // and more cards when one was ("GTX 650 660 760 960": a list of cards for sale)
  const prefixed = found.length;
  for (const m of t.matchAll(/(?<![a-z0-9.,/-])(\d{3,4})\s*(ti\s*super|ti|super)?(?!\s*(gb|mb|mhz|w\b|watt|mm|hz|rpm|bit|rs|lkr)|[.,]\d|\d)(?![a-z0-9])/g)) {
    const label = nvidiaByNumber(m[1], m[2]);
    if (label && (!prefixed || !found.some(f => f.endsWith(` ${m[1]}${suffix(m[2])}`)))) add(label);
  }
  return found;
}

/** "1660" -> "GTX 1660", "3060" + "ti" -> "RTX 3060 Ti"; null for numbers that aren't NVIDIA chips. */
function nvidiaByNumber(num: string, suf?: string): string | null {
  for (const series of ['RTX', 'GTX', 'GT', 'GTS']) {
    const label = `${series} ${num}${suffix(suf)}`;
    if (NVIDIA[label]) return label;
  }
  return null;
}

/** Memory size stated in the text ("8GB", "12 GB GDDR6"), ignoring system RAM mentions. */
function statedVram(text: string, allowed: number[]): number | null {
  // "8GB", "12 GB", and board codes like "O3G", "2GD5", "4G"
  const sizes = [...text.normalize('NFKC').toLowerCase().matchAll(/(?<![a-z0-9])o?(\d{1,2})\s*g(?:b|d[56])?(?![a-z0-9])(?!\s*(ram|ddr[345]\b|system|sodimm))/g)].map(m => Number(m[1]));
  return sizes.find(s => allowed.includes(s)) ?? null;
}

export function identifyGpu(title: string, description = ''): GpuIdentity {
  const none: GpuIdentity = { brand: null, brandLabel: null, model: null, modelLabel: null, vramGb: null, multi: false };
  let chips = gpuChips(title);
  if (!chips.length) chips = gpuChips(description.slice(0, 300));
  if (!chips.length) return none;
  if (chips.length > 1) return { ...none, multi: true };
  const label = chips[0];
  const vendor = VENDORS.find(v => (v.chips as Record<string, number[]>)[label])!;
  const allowed = (vendor.chips as Record<string, number[]>)[label];
  const vram = statedVram(title, allowed) ?? statedVram(description.slice(0, 500), allowed) ?? (allowed.length === 1 ? allowed[0] : null);
  return { brand: vendor.key, brandLabel: vendor.label, model: slug(label), modelLabel: label, vramGb: vram, multi: false };
}

/** List page "details" chip / ad page condition -> our condition. */
export function gpuCondition(details: string): 'new' | 'used' | 'unknown' {
  if (/brand\s*new|^new$/i.test(details.trim())) return 'new';
  if (/used|refurbished|reconditioned/i.test(details)) return 'used';
  return 'unknown';
}

// ---- keyword faults ---------------------------------------------------------------------

const g = (code: GpuFaultCode, re: RegExp): Rule => r('defect', GPU_FAULTS[code].severity, GPU_FAULTS[code].label, re);

export const GPU_RULES: Rule[] = [
  r('replica', 'critical', 'fake / rebranded card', /\b(fake|rebrand(ed)?|clone|replica)\b/i),
  g('no_output', /\b(no\s*(display|output|signal)|not\s*(detect(ed|ing)|showing\s*(display|anything))|dead\s*(card|vga|gpu)|(card|vga|gpu)\s*(is\s*)?(dead|not\s*working|doesn'?t\s*work))\b/i),
  g('for_parts', /\b(for\s*parts|parts\s*only|for\s*repair|for\s*spares)\b/i),
  g('artifacts', /\bartifact(s|ing)?\b|\b(display|screen)\s*(lines|glitch(es|ing)?)\b/i),
  g('crashes', /\b(driver\s*(crash|error|issue|problem)s?|crash(es|ing)?|code\s*43|black\s*screen|restart(s|ing)?\s*(when|in|on)\s*(gaming|games|load))\b/i),
  g('overheating', /\b(over\s*heat(s|ing)?|heat(ing)?\s*(issue|problem)|high\s*temp(erature)?s?)\b/i),
  g('power_issue', new RegExp(String.raw`\bpower\s*${LIST}${BAD}|\b(power\s*connector|pcie?\s*power)\s*(issue|problem|damage(d)?|burn(t|ed)?)\b`, 'i')),
  g('vram_fault', /\b(vram|memory)\s*(issue|problem|fault|error)s?\b/i),
  g('physical_damage', /\b(broken|cracked|damaged|bent)\s*(pcb|board|connector|bracket|pcie|slot)\b|\b(pcb|connector|pcie)\s*(is\s*)?(broken|damage(d)?|crack(ed)?|bent)\b/i),
  g('fan_fault', new RegExp(String.raw`\bfans?\s*${LIST}(${BAD}|noise|noisy|broken|replace(d|ment)?\s*needed)`, 'i')),
  r('defect', 'major', 'Has an unspecified issue', /\b(small|minor|little|slight|some)\s+(issue|problem|fault)s?\b|\bhas\s+(an?\s+)?(issue|problem|fault)s?\b|\b(needs?\s*(repair|fix)|repair\s*(needed|required))\b/i),
  // not one card for sale
  r('not_phone', 'critical', 'wanted / looking for', /\b(wanted|looking\s*for|want\s*to\s*buy|buying)\b/i),
  r('not_phone', 'critical', 'accessory', /\b(adapter|converter|riser|cable|bracket\s*only|cooler\s*only|fan\s*only|backplate\s*only|box\s*only)\b/i),
  // notes
  r('soft', 'minor', 'used for mining', /\b(mining|mined|crypto)\b/i),
  r('soft', 'minor', 'repaired before', /\b(repaired|re-?balled|reflowed)\b/i),
  r('soft', 'minor', 'no bill / box', /\b(no|without)\s*(bill|box|receipt)\b/i),
];

/** Keyword pass for a graphics card ad (the AI check replaces it later). */
export function classifyGpu(title: string, description = '') {
  const c = classify(title, description, GPU_RULES);
  return { ...c, notPhone: c.notPhone };
}
