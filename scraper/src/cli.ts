// Command line entry.
//   node src/cli.ts spike [--list-pages 20] [--ad-pages 50] [--out ../data/spike]
//   node src/cli.ts backfill [--max-pages-per-slice N] [--out ../data/backfill.jsonl]
//   node src/cli.ts poll [--pages 2]

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { backfill, dedupe, freshPoll, sliceLabel } from './crawl.ts';
import { classify } from './defects.ts';
import { extractInitialData } from './extract.ts';
import { adUrl, Fetcher, listUrl } from './fetcher.ts';
import { identifyDetail, productKey, productKeyString, Taxonomy } from './identify.ts';
import { type AdDetail, type ListItem, type TaxonomyBrand, parseAdData, parseListData, parseListPage } from './parse.ts';
import { sanitizeAdData, sanitizeListData } from './sanitize.ts';

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name: string, def: string) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? def : args[i + 1];
};
function loadTaxonomy(fallback: TaxonomyBrand[]): Taxonomy {
  const file = opt('taxonomy', 'taxonomy.json');
  if (existsSync(file)) return new Taxonomy(JSON.parse(readFileSync(file, 'utf8')).brands);
  log(`no ${file}; model matching limited (run the taxonomy command)`);
  return new Taxonomy(fallback);
}
const log = (m: string) => console.error(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

async function spike() {
  const listPages = Number(opt('list-pages', '20'));
  const adPages = Number(opt('ad-pages', '50'));
  const out = opt('out', '../data/spike');
  mkdirSync(join(out, 'fixtures'), { recursive: true });
  const f = new Fetcher({ log });

  const items: ListItem[] = [];
  let tax: Taxonomy | null = null;
  for (let page = 1; page <= listPages; page++) {
    const html = await f.get(listUrl({ page }));
    const d = extractInitialData(html);
    const lp = parseListData(d);
    if (!lp.ok) { log(`page ${page}: ${lp.error}`); continue; }
    tax ??= loadTaxonomy(lp.brands);
    if (page <= 2) writeFileSync(join(out, 'fixtures', `list-page-${page}.json`), JSON.stringify(sanitizeListData(d)));
    items.push(...lp.ads, ...lp.topAds);
    log(`list page ${page}: ${lp.ads.length} ads (total ${lp.total})`);
  }
  const uniq = dedupe(items);
  const ided = uniq.map(it => ({ it, id: tax!.identifyListItem(it) }));
  const withModel = ided.filter(x => x.id.model).length;
  const withStorage = ided.filter(x => x.id.storageGb !== null).length;
  const withKey = ided.filter(x => productKey(x.id)).length;

  // Ad pages: a spread across the sample
  const details: AdDetail[] = [];
  const step = Math.max(1, Math.floor(uniq.length / adPages));
  for (let i = 0; i < uniq.length && details.length < adPages; i += step) {
    const html = await f.get(adUrl(uniq[i].slug));
    const d = extractInitialData(html);
    const ad = parseAdData(d);
    if (!ad) { log(`ad ${uniq[i].slug}: no adDetail`); continue; }
    if (details.length < 10) writeFileSync(join(out, 'fixtures', `ad-${ad.id}.json`), JSON.stringify(sanitizeAdData(d)));
    details.push(ad);
  }
  let agree = 0, compared = 0;
  const detailRows = details.map(ad => {
    const listId = tax!.identifyListItem(uniq.find(u => u.id === ad.id)!);
    const det = identifyDetail(ad);
    if (det.model) { compared++; if (listId.model === det.model) agree++; }
    const c = classify(ad.title, ad.description);
    return { id: ad.id, title: ad.title, price: ad.priceLkr, brand: det.brand, model: det.model, storage: det.storageGb, condition: det.condition,
      listModel: listId.model, listStorage: listId.storageGb, views: ad.views, postedAt: ad.postedAt, flags: c.reasons, notes: c.softNotes };
  });

  const report = {
    fetchedAt: new Date().toISOString(),
    requests: f.requests,
    listItems: uniq.length,
    identification: { withModel, withStorage, withProductKey: withKey, total: uniq.length },
    titleVsDetailModelAgreement: `${agree}/${compared}`,
    adsWithDefectFlags: detailRows.filter(r => r.flags.length).length,
    adsSampled: detailRows.length,
  };
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 1));
  writeFileSync(join(out, 'detail-sample.json'), JSON.stringify(detailRows, null, 1));
  writeFileSync(join(out, 'list-sample.json'), JSON.stringify(ided.map(x => ({ title: x.it.title, price: x.it.priceLkr, ...x.id })), null, 1));
  console.log(JSON.stringify(report, null, 1));
}

async function runBackfill() {
  const out = opt('out', '../data/backfill.jsonl');
  const maxPages = args.includes('--max-pages-per-slice') ? Number(opt('max-pages-per-slice', '1')) : undefined;
  writeFileSync(out, '');
  const f = new Fetcher({ log });
  const seen = new Set<string>();
  let tax: Taxonomy | null = null;
  for await (const r of backfill(f, {
    maxPagesPerSlice: maxPages,
    onSlice: (s, total, action, note) => log(`${action} ${sliceLabel(s)} total=${total}${note ? ` ${note}` : ''}`),
  })) {
    tax ??= loadTaxonomy(r.data.brands);
    for (const it of [...r.data.ads, ...r.data.topAds]) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      appendFileSync(out, JSON.stringify({ ...it, ...tax.identifyListItem(it), slice: sliceLabel(r.slice) }) + '\n');
    }
    if (r.page % 20 === 0) log(`${sliceLabel(r.slice)} page ${r.page}: ${seen.size} unique ads so far`);
  }
  log(`done: ${seen.size} unique ads, ${f.requests} requests`);
}

async function poll() {
  const f = new Fetcher({ log });
  const pages = Number(opt('pages', '2'));
  let tax: Taxonomy | null = null;
  for await (const r of freshPoll(f, pages)) {
    tax ??= loadTaxonomy(r.data.brands);
    for (const it of r.data.ads) {
      const id = tax.identifyListItem(it);
      const k = productKey(id);
      console.log(`${it.priceRaw.padEnd(12)} ${k ? productKeyString(k).padEnd(40) : '(unidentified)'.padEnd(40)} ${it.title}`);
    }
  }
}

/** Brand -> model taxonomy. Only brand pages carry their model list, so fetch each once. */
async function taxonomy() {
  const out = opt('out', 'taxonomy.json');
  const f = new Fetcher({ log });
  const root = parseListPage(await f.get(listUrl({})));
  const brands: TaxonomyBrand[] = [];
  for (const b of root.brands) {
    const page = parseListPage(await f.get(listUrl({ brand: b.key })));
    const full = page.brands.find(x => x.key === b.key);
    brands.push({ ...b, models: full?.models ?? [] });
    log(`${b.label}: ${full?.models.length ?? 0} models`);
  }
  writeFileSync(out, JSON.stringify({ fetchedAt: new Date().toISOString(), brands }, null, 1) + '\n');
}

const commands: Record<string, () => Promise<void>> = { spike, backfill: runBackfill, poll, taxonomy };
if (!commands[cmd]) {
  console.error(`usage: node src/cli.ts <${Object.keys(commands).join('|')}> [options]`);
  process.exit(1);
}
await commands[cmd]();
