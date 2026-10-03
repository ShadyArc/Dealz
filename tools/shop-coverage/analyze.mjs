import fs from 'node:fs';
const ACC = /\b(case|cover|tempered|glass|protector|guard|cable|charger|charging|adapter|strap|lens|holder|stand|mount|skin|pouch|stylus|pencil|wallet|film|hub|dongle|tripod|ring light|memory card|sd card|sleeve|bag|backpack|grip|cleaning|replacement|battery pack|power bank|powerbank|car |mouse|keyboard|bumper|folio|magsafe|clip|sticker|refurbished|used|pre-owned|box only)\b/i;
const CATS = [
  ['tablet', /\b(ipad|galaxy tab|tab s\d|tab a\d|matepad|redmi pad|xiaomi pad|poco pad|honor pad|lenovo tab|oneplus pad)\b/i],
  ['laptop', /\b(macbook|laptop|notebook|thinkpad|vivobook|ideapad|zenbook|chromebook|surface laptop|imac|mac mini|mac studio)\b/i],
  ['watch', /\b(watch|smart band|mi band|smartband|fit\s?\d|galaxy fit|ring)\b/i],
  ['audio', /\b(airpods|buds|earbuds|earphones?|headphones?|headset|speaker|soundbar|earpods|tws|wh-1000|wf-1000|beats|marshall|jbl)\b/i],
  ['gaming', /\b(playstation|ps5|ps4|xbox|nintendo|switch 2|steam deck|dualsense|rog ally|legion go|meta quest|oculus)\b/i],
  ['camera', /\b(dji|gopro|insta360|osmo|pocket 3|mini 4|camera|drone)\b/i],
  ['phone', /\b(iphone|galaxy [szamf]\d|galaxy z|redmi|poco|xiaomi \d|pixel \d|oneplus|vivo|oppo|realme|honor|infinix|tecno|nothing phone|motorola|moto [geg]|huawei|nokia|zte|itel)\b/i],
];
const NOISE = /\b(apple|samsung|xiaomi|google|brand new|new|official|genuine|original|with|warranty|year|years|yr|months?|gnext|e-?sim|dual sim|single sim|physical sim|nano sim|5g|4g|lte|wifi|wi-fi|cellular|international|global|version|sri lanka|smartphone|mobile phone|phone|unlocked|active|chinese|japan|usa|us|uk|ksa|uae|hk|india|edition|model|colou?rs?|black|white|blue|green|red|pink|purple|yellow|gold|silver|gray|grey|titanium|natural|desert|midnight|starlight|graphite|mint|lavender|cream|violet|orange|teal|ultramarine|cosmic|sage|mist|sky|deep|space|jet|rose|light|dark|and|the|for|by|lk|pvt|ltd)\b/gi;
function key(name, cat) {
  let s = name.toLowerCase().replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/[–—|,+]/g, ' ');
  const st = [...s.matchAll(/(\d+)\s?(gb|tb)\b/g)].map(m => Number(m[1]) * (m[2] === 'tb' ? 1024 : 1));
  const slash = s.match(/\b\d{1,2}\s?\/\s?(\d{2,4})\s?(gb)?\b/);
  if (slash) st.push(Number(slash[1]));
  const storage = st.length ? Math.max(...st) : null;
  s = s.replace(/\d+\s?(gb|tb)\b/g, ' ').replace(/\b\d{1,2}\s?\/\s?\d{2,4}\b/g, ' ').replace(NOISE, ' ').replace(/[^a-z0-9 ]/g, ' ');
  const words = s.split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  // storage matters for phones/tablets/laptops; for others the model is enough
  return (['phone', 'tablet', 'laptop'].includes(cat) ? [...words, storage ? storage + 'g' : 'nostorage'] : words).join(' ');
}
const shops = {};
for (const f of fs.readdirSync('.').filter(f => f.startsWith('items-'))) {
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (!d.items) continue;
  let items = d.items;
  if (f.includes('LuxuryX')) {
    const by = new Map();
    for (const it of items.filter(i => i.stock)) { const b = by.get(it.url); if (!b || it.price < b.price) by.set(it.url, { ...it, name: it.name.replace(/\s+-\s+[^-]+$/, ''), modelOnly: true }); }
    items = [...by.values()];
  }
  shops[f.slice(6, -5)] = items;
}
const groups = {}; // cat -> key -> Map(shop -> price)
const models = {}; // same, ignoring storage
const perShop = {};
for (const [shop, items] of Object.entries(shops)) {
  perShop[shop] = { total: items.length, inStock: 0, byCat: {} };
  for (const it of items) {
    if (!it.stock || !(it.price > 1000)) continue;
    perShop[shop].inStock++;
    if (ACC.test(it.name)) { perShop[shop].byCat.accessory = (perShop[shop].byCat.accessory || 0) + 1; continue; }
    const cat = (CATS.find(([, re]) => re.test(it.name)) ?? ['other'])[0];
    perShop[shop].byCat[cat] = (perShop[shop].byCat[cat] || 0) + 1;
    if (cat === 'other') continue;
    const k = key(it.name, cat); if (!k) continue;
    const mk = k.replace(/ (\d+g|nostorage)$/, '');
    const mg = ((models[cat] ??= {})[mk] ??= new Map());
    if (!mg.has(shop) || mg.get(shop).price > it.price) mg.set(shop, { price: it.price, name: it.name });
    if (it.modelOnly) continue;
    const g = ((groups[cat] ??= {})[k] ??= new Map());
    if (!g.has(shop) || g.get(shop).price > it.price) g.set(shop, { price: it.price, name: it.name });
  }
}
console.log('\n== Per shop (in stock, by category)');
for (const [s, v] of Object.entries(perShop)) console.log(s.padEnd(14), String(v.total).padStart(5), 'items,', String(v.inStock).padStart(5), 'in stock ·', Object.entries(v.byCat).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(', '));
console.log('\n== Coverage by category: exact (model+storage) products / 2+ shops / 3+ shops  |  model-level products / 2+ / 3+');
const summary = {};
for (const [cat, ks] of Object.entries(groups)) {
  const all = Object.values(ks); const two = all.filter(m => m.size >= 2).length; const three = all.filter(m => m.size >= 3).length;
  const ma = Object.values(models[cat] ?? {}); const m2 = ma.filter(m => m.size >= 2).length, m3 = ma.filter(m => m.size >= 3).length;
  summary[cat] = { products: all.length, two, three, models: ma.length, m2, m3 };
  console.log(cat.padEnd(8), String(all.length).padStart(5), String(two).padStart(5), String(three).padStart(5), '  |', String(ma.length).padStart(5), String(m2).padStart(5), String(m3).padStart(5));
}
console.log('\n== Examples (most shops)');
for (const [cat, ks] of Object.entries(groups)) {
  const top = Object.entries(ks).filter(([, m]) => m.size >= 2).sort((a, b) => b[1].size - a[1].size).slice(0, 4);
  for (const [k, m] of top) {
    const sorted = [...m.entries()].sort((a, b) => a[1].price - b[1].price);
    const lo = sorted[0][1].price, hi = sorted.at(-1)[1].price;
    console.log(`${cat}: "${k}" ${m.size} shops · Rs ${lo.toLocaleString()} – ${hi.toLocaleString()} (${Math.round((hi - lo) / lo * 100)}% gap) · cheapest ${sorted[0][0]}`);
  }
}
fs.writeFileSync('summary.json', JSON.stringify({ perShop, summary }, null, 1));
