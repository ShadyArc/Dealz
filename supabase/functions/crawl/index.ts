// crawl: one pg_cron tick of polite ikman crawling (~45 s of work, then exit).
//   POST {"mode":"backfill"}  continue the running backfill (queue in public.backfill_slices)
//   POST {"mode":"details"}   fetch ad pages for listings that don't have them yet / need a re-check
//   POST {"mode":"poll"}      newest list pages (stop when nothing is new), ad pages of the new ads, reprice
// Called by public.crawl_invoke() with the x-crawl-secret header (value in Vault); JWT check is off.
// Answers immediately and keeps working in the background, because pg_net doesn't wait long.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { CAP, freshSlices, type Slice, sliceLabel, splitSlice } from '../../../scraper/src/crawl.ts';
import { adUrl, BlockedError, Fetcher, GoneError, gpuListUrl, listUrl, MAX_PAGE } from '../../../scraper/src/fetcher.ts';
import { Taxonomy } from '../../../scraper/src/identify.ts';
import { detailRow, gpuPageRows, mergeBrands, pageRows, type TaxonomyRow, taxonomyRows } from '../../../scraper/src/ingest.ts';
import { parseAdPage, parseListPage } from '../../../scraper/src/parse.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const BUDGET_MS = 45_000; // stop starting new requests after this
const LOCK_SECONDS = 120; // longer than budget + one slow request
const BLOCK_PAUSE_MINUTES = 60;
const POLL_MAX_PAGES = 3;
const GPU_SWEEP_PAGES = 3; // VGA Cards pages per poll while the daily sweep runs (~27 pages in all)

type Mode = 'backfill' | 'details' | 'poll';
const MODES: Mode[] = ['backfill', 'details', 'poll'];

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

Deno.serve(async req => {
  const ok = await rpc<boolean>('crawl_secret_ok', { p_secret: req.headers.get('x-crawl-secret') ?? '' }).catch(() => false);
  if (!ok) return new Response('forbidden', { status: 403 });
  const { mode } = await req.json().catch(() => ({ mode: null }));
  if (!MODES.includes(mode)) return new Response('bad mode', { status: 400 });
  if ((await rpc<boolean | null>('crawl_try_lock', { p_seconds: LOCK_SECONDS })) !== true) {
    return new Response('busy or paused', { status: 202 });
  }
  EdgeRuntime.waitUntil(run(mode).finally(() => rpc('crawl_unlock').catch(e => console.error(e))));
  return new Response(`started ${mode}`, { status: 202 });
});

async function run(mode: Mode) {
  const started = Date.now();
  const f = new Fetcher({ log: m => console.log(m) });
  const inBudget = () => Date.now() - started < BUDGET_MS;
  try {
    if (mode === 'backfill') await backfillTick(f, inBudget);
    else if (mode === 'poll') await pollTick(f, inBudget);
    else await detailsTick(f, inBudget);
  } catch (e) {
    if (e instanceof BlockedError) {
      console.error(`blocked: ${e.message}; pausing ${BLOCK_PAUSE_MINUTES} min`);
      await rpc('crawl_pause', { p_minutes: BLOCK_PAUSE_MINUTES, p_note: e.message });
      await db.from('scrape_runs').insert({ kind: mode, finished_at: new Date().toISOString(), errors: 1, note: `blocked: ${e.message}` });
    } else {
      console.error(e);
    }
  }
  console.log(`${mode} tick: ${f.requests} requests in ${Math.round((Date.now() - started) / 1000)} s`);
}

interface SliceRow { id: number; run_id: number; location: string | null; condition: Slice['condition'] | null; brand: string | null; next_page: number }

async function backfillTick(f: Fetcher, inBudget: () => boolean) {
  let stored = await loadTaxonomy();
  while (inBudget()) {
    const [s] = await rpc<SliceRow[]>('backfill_next');
    if (!s) {
      const runs = await db.from('scrape_runs').select('id').eq('kind', 'backfill').eq('status', 'running');
      for (const r of runs.data ?? []) await rpc('backfill_finish_if_done', { p_run_id: r.id });
      return;
    }
    try {
      stored = await backfillSlice(f, s, stored);
    } catch (e) {
      if (e instanceof BlockedError) throw e;
      console.error(`slice ${s.id}: ${e}`);
      await rpc('backfill_slice_error', { p_slice_id: s.id, p_error: String(e).slice(0, 500) });
    }
  }
}

/** Fetch the slice's next page and act on it. Returns the (possibly extended) stored taxonomy. */
async function backfillSlice(f: Fetcher, s: SliceRow, stored: TaxonomyRow[]): Promise<TaxonomyRow[]> {
  const slice: Slice = { location: s.location ?? undefined, condition: s.condition ?? undefined, brand: s.brand ?? undefined };
  const page = s.next_page;
  const lp = parseListPage(await f.get(listUrl({ ...slice, page })));
  if (!lp.ok) throw new Error(lp.error);

  // Brand pages list that brand's models: keep the taxonomy current before identifying.
  const tax = taxonomyRows({ ...lp, brands: lp.brands.filter(b => b.models.length) });
  if (page === 1 && tax.length) {
    await rpc('ingest_taxonomy', { p_rows: tax });
    const fresh = new Set(tax.map(t => `${t.brand}/${t.ikman_key}`));
    stored = [...stored.filter(t => !fresh.has(`${t.brand}/${t.ikman_key}`)), ...tax];
  }

  if (page === 1 && lp.total > CAP) {
    let children: Slice[] | null = null;
    try {
      children = splitSlice(slice, lp);
    } catch (e) {
      console.error(`${e}; crawling the first ${MAX_PAGE} pages only`);
    }
    if (children) {
      await rpc('backfill_split', { p_slice_id: s.id, p_total: lp.total, p_children: children });
      return stored;
    }
  }
  const lastPage = Math.max(1, Math.min(Math.ceil(lp.total / lp.pageSize), MAX_PAGE));
  if (page > 1 && lp.activePage !== page) { // ikman reset us to page 1: past the end
    await rpc('backfill_progress', { p_slice_id: s.id, p_next_page: page, p_total: lp.total, p_last_page: lastPage, p_done: true });
    return stored;
  }

  const rows = pageRows(lp, new Taxonomy(mergeBrands(stored, lp)));
  if (rows.length) await rpc('ingest_list_items', { p_run_id: s.run_id, p_items: rows });
  await rpc('backfill_progress', {
    p_slice_id: s.id, p_next_page: page + 1, p_total: lp.total, p_last_page: lastPage, p_done: page >= lastPage,
  });
  return stored;
}

async function detailsTick(f: Fetcher, inBudget: () => boolean) {
  const queue = await rpc<{ id: string; slug: string }[]>('details_next', { p_limit: 20 });
  if (!queue.length) return;
  const { data: run, error } = await db.from('scrape_runs').insert({ kind: 'details' }).select('id').single();
  if (error) throw error;
  let errors = 0;
  try {
    for (const item of queue) {
      if (!inBudget()) break;
      try {
        const ad = parseAdPage(await f.get(adUrl(item.slug)));
        if (!ad) await rpc('mark_listing_gone', { p_run_id: run.id, p_id: item.id }); // page without an ad
        else await rpc('ingest_detail', { p_run_id: run.id, p_row: detailRow(ad) });
      } catch (e) {
        if (e instanceof GoneError) await rpc('mark_listing_gone', { p_run_id: run.id, p_id: item.id });
        else if (e instanceof BlockedError) throw e;
        else {
          errors++;
          console.error(`${item.slug}: ${e}`);
          await rpc('mark_detail_failed', { p_id: item.id });
        }
      }
    }
  } finally {
    await db.from('scrape_runs').update({ finished_at: new Date().toISOString(), errors }).eq('id', run.id);
  }
}

/**
 * Newest ads first: ikman's default order. Pages 1..3 until a page brings nothing new
 * (pinned top ads repeat on every page, so "new" is what the DB hasn't seen).
 * Then ad pages for the new ads, so defects/storage are known before alerts (M5), then reprice.
 */
async function pollTick(f: Fetcher, inBudget: () => boolean) {
  const runId = await rpc<number>('poll_begin');
  const started = new Date().toISOString();
  let errors = 0;
  const notes: string[] = [];
  try {
    const stored = await loadTaxonomy();
    for (let page = 1; page <= POLL_MAX_PAGES && inBudget(); page++) {
      const lp = parseListPage(await f.get(listUrl({ page })));
      if (!lp.ok) throw new Error(lp.error);
      const res = await rpc<{ seen: number; new: number }>('ingest_list_items', {
        p_run_id: runId, p_items: pageRows(lp, new Taxonomy(mergeBrands(stored, lp))),
      });
      if (res.new === 0) break;
    }

    // ikman's cache can serve page 1 hours old: also read a few condition / district pages in
    // rotation (each has its own cache timer), so new ads still come in when page 1 is stale.
    try {
      for (const slice of freshSlices(runId)) {
        if (!inBudget()) break;
        const lp = parseListPage(await f.get(listUrl(slice)));
        if (!lp.ok) throw new Error(`${sliceLabel(slice)}: ${lp.error}`);
        await rpc('ingest_list_items', { p_run_id: runId, p_items: pageRows(lp, new Taxonomy(mergeBrands(stored, lp))) });
      }
    } catch (e) {
      if (e instanceof BlockedError) throw e;
      errors++;
      notes.push(`slices: ${String(e).slice(0, 200)}`);
      console.error('slices', e);
    }

    // Graphics cards (ikman VGA Cards): the newest page every poll, plus a daily sweep of all pages
    // a few at a time, so ads that disappeared are noticed (public.gpu_sweep_* keep the place).
    // A problem here never costs the phone poll (only an ikman block stops the tick).
    try {
      if (inBudget()) {
        const lp = parseListPage(await f.get(gpuListUrl(1)));
        if (lp.ok) await rpc('ingest_list_items', { p_run_id: runId, p_items: gpuPageRows(lp) });
      }
      for (let n = 0; n < GPU_SWEEP_PAGES && inBudget(); n++) {
        const page = await rpc<number | null>('gpu_sweep_next');
        if (!page) break;
        const lp = parseListPage(await f.get(gpuListUrl(page)));
        if (!lp.ok) throw new Error(lp.error);
        const last = page >= Math.min(Math.ceil(lp.total / lp.pageSize), MAX_PAGE) || (page > 1 && lp.activePage !== page);
        if (lp.activePage === page) await rpc('ingest_list_items', { p_run_id: runId, p_items: gpuPageRows(lp) });
        await rpc('gpu_sweep_done', { p_page: page, p_last: last });
      }
    } catch (e) {
      if (e instanceof BlockedError) throw e;
      errors++;
      notes.push(`graphics cards: ${String(e).slice(0, 200)}`);
      console.error('graphics cards', e);
    }

    const { data: fresh, error } = await db.from('listings').select('id, slug')
      .gte('first_seen_at', started).is('detail_fetched_at', null)
      .order('first_seen_at', { ascending: false }).limit(15);
    if (error) throw error;
    for (const item of fresh ?? []) {
      if (!inBudget()) break;
      try {
        const ad = parseAdPage(await f.get(adUrl(item.slug)));
        if (!ad) await rpc('mark_listing_gone', { p_run_id: runId, p_id: item.id });
        else await rpc('ingest_detail', { p_run_id: runId, p_row: detailRow(ad) });
      } catch (e) {
        if (e instanceof GoneError) await rpc('mark_listing_gone', { p_run_id: runId, p_id: item.id });
        else if (e instanceof BlockedError) throw e;
        else { errors++; console.error(`${item.slug}: ${e}`); } // stays queued for the details pass
      }
    }
    const pricing = await rpc<Record<string, number>>('refresh_pricing');
    notes.push(`deals ${pricing.deals ?? 0}`);
  } catch (e) {
    errors++;
    notes.push(String(e).slice(0, 300));
    throw e;
  } finally {
    await rpc('run_finish', { p_run_id: runId, p_errors: errors, p_note: notes.join('; ') || null });
  }
}

async function loadTaxonomy(): Promise<TaxonomyRow[]> {
  const rows: TaxonomyRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('model_taxonomy')
      .select('brand, brand_label, ikman_key, model, model_label, ad_count')
      .order('brand').order('ikman_key').range(from, from + 999);
    if (error) throw error;
    rows.push(...(data as TaxonomyRow[]));
    if (!data || data.length < 1000) return rows;
  }
}
