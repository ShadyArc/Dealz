// Coverage check: read each shop's public product feed (robots-respecting, slow), save name/price/stock.
import fs from 'node:fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const SHOPS = [
  ['Celltronics', 'https://celltronics.lk', 'woo'], ['iDealz', 'https://idealz.lk', 'woo'],
  ['Genius Mobile', 'https://www.geniusmobile.lk', 'woo'], ['Dialcom', 'https://dialcom.lk', 'woo'],
  ['Doctor Mobile', 'https://www.doctormobile.lk', 'woo'], ['iPlanet', 'https://appleiplanet.com', 'woo'],
  ['iStore', 'https://appleistore.lk', 'woo'], ['Apple Mall', 'https://www.applemall.lk', 'woo'],
  ['Future World', 'https://futureworld.com.lk', 'woo'], ['X-Mobile', 'https://xmobile.lk', 'woo'],
  ['BuyZone', 'https://www.buyzone.lk', 'woo'],
  ['SimplyTek', 'https://www.simplytek.lk', 'shopify'], ['Francium', 'https://www.francium.lk', 'shopify'],
  ['iSpot', 'https://ispot.lk', 'shopify'],
];
async function get(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en' }, signal: AbortSignal.timeout(40000) });
  return { status: r.status, headers: r.headers, text: await r.text() };
}
function robots(txt, path) {
  // Groups apply to all their User-agent lines; we follow the "*" group. Longest matching rule wins; Allow wins ties.
  const groups = []; let cur = null, lastWasUa = false;
  for (const raw of txt.split('\n')) {
    const l = raw.replace(/#.*/, '').trim(); if (!l) continue;
    const i = l.indexOf(':'); if (i < 0) continue;
    const k = l.slice(0, i).trim().toLowerCase(), v = l.slice(i + 1).trim();
    if (k === 'user-agent') { if (!lastWasUa) groups.push(cur = { uas: [], rules: [], delay: 0 }); cur.uas.push(v.toLowerCase()); lastWasUa = true; continue; }
    lastWasUa = false; if (!cur) continue;
    if ((k === 'allow' || k === 'disallow') && v) cur.rules.push({ allow: k === 'allow', pat: v });
    if (k === 'crawl-delay') cur.delay = Number(v) || 0;
  }
  const g = groups.filter(g => g.uas.includes('*'));
  const rules = g.flatMap(x => x.rules), delay = Math.max(0, ...g.map(x => x.delay));
  const toRe = p => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
  let best = null;
  for (const r of rules) if (toRe(r.pat).test(path) && (!best || r.pat.length > best.pat.length || (r.pat.length === best.pat.length && r.allow))) best = r;
  return { blocked: !!best && !best.allow, rule: best?.pat, delay };
}
const only = process.argv[2];
for (const [name, base, kind] of SHOPS) {
  if (only && only !== name) continue;
  const out = `items-${name.replace(/\W/g, '')}.json`;
  if (fs.existsSync(out)) { console.log(name, 'cached'); continue; }
  const path = kind === 'woo' ? '/wp-json/wc/store/v1/products' : '/products.json';
  let rb = { blocked: false, delay: 0 };
  try { rb = robots((await get(base + '/robots.txt')).text, path); } catch {}
  if (rb.blocked) { console.log(name, 'SKIP: robots disallows', path, 'rule', rb.rule); fs.writeFileSync(out, JSON.stringify({ skipped: 'robots' })); continue; }
  const wait = Math.max(3000, rb.delay * 1000);
  const items = []; let note = '';
  for (let page = 1; page <= 60; page++) {
    const url = kind === 'woo' ? `${base}${path}?per_page=100&page=${page}` : `${base}${path}?limit=250&page=${page}`;
    let r; try { r = await get(url); } catch (e) { note = 'error ' + e; break; }
    if (r.status !== 200) { note = `HTTP ${r.status} p${page}`; break; }
    let j; try { j = JSON.parse(r.text); } catch { note = 'not json'; break; }
    const list = kind === 'woo' ? j : j.products;
    if (!Array.isArray(list) || !list.length) break;
    for (const p of list) {
      if (kind === 'woo') {
        const mu = p.prices?.currency_minor_unit ?? 0;
        items.push({ name: p.name.replace(/&#8211;|&amp;|&#038;/g, m => ({ '&#8211;': '-', '&amp;': '&', '&#038;': '&' })[m]), price: Number(p.prices?.price) / 10 ** mu,
          min: Number(p.prices?.price_range?.min_amount ?? 0) / 10 ** mu || null, stock: p.is_in_stock, cats: (p.categories || []).map(c => c.name), url: p.permalink });
      } else {
        const avail = p.variants.filter(v => v.available);
        items.push({ name: p.title, price: Math.min(...(avail.length ? avail : p.variants).map(v => Number(v.price))), stock: avail.length > 0,
          cats: [p.product_type].filter(Boolean), url: `${base}/products/${p.handle}` });
      }
    }
    if (list.length < (kind === 'woo' ? 100 : 250)) break;
    await sleep(wait);
  }
  fs.writeFileSync(out, JSON.stringify({ items, note }));
  console.log(name, items.length, 'items', note, `(delay ${wait / 1000}s)`);
  await sleep(2000);
}
