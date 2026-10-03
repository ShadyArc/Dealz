import fs from 'node:fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36';
const pages = process.argv.slice(2);
const items = [];
for (const u of pages) {
  const s = await (await fetch(u, { headers: { 'User-Agent': UA } })).text();
  for (const m of s.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    let j; try { j = JSON.parse(m[1]); } catch { continue; }
    if (!/Product/.test(j['@type'])) continue;
    const o = j.offers ?? {};
    const variants = (j.hasVariant ?? []).map(v => ({ name: v.name, price: Number(v.offers?.price), stock: !/OutOfStock|SoldOut|Discontinued/.test(v.offers?.availability ?? '') }));
    if (variants.length) items.push(...variants.map(v => ({ ...v, cats: [j.category], url: j.url })));
    else items.push({ name: j.name, price: Number(o.lowPrice ?? o.price), stock: !/OutOfStock/.test(o.availability ?? ''), cats: [j.category], url: j.url, lowOnly: true });
  }
  await new Promise(r => setTimeout(r, 3000));
}
fs.writeFileSync('cov/items-LuxuryX.json', JSON.stringify({ items, note: 'category pages; cheapest variant only' }));
console.log('LuxuryX', items.length, 'items');
