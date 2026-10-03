// shop-match: one pg_cron tick of AI matching for the Shops tab. Takes up to BATCH product names
// the rules couldn't match well (public.shop_ai_next), asks Gemini once for their canonical
// identity, turns that into matching keys and stores them (public.shop_ai_apply). Each name is
// asked about once. Calls count against the same daily cap as the ad check (llm_calls).
// Called by public.shop_match_invoke() with x-crawl-secret; works in the background.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { Taxonomy } from '../../../scraper/src/identify.ts';
import { aiKey, aiTitle, parseShopAi, shopAiRequest } from '../../../scraper/src/shopai.ts';

const BATCH = 25;

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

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
  const key = Deno.env.get('GEMINI_API_KEY');
  if (!key) return new Response('GEMINI_API_KEY not set', { status: 200 });
  EdgeRuntime.waitUntil(match(key).catch(e => console.error(e)));
  return new Response('started', { status: 202 });
});

async function match(key: string) {
  if ((await rpc<number>('shop_ai_budget')) <= 0) return;
  const names = await rpc<{ hash: string; name: string; attrs: string | null }[]>('shop_ai_next', { p_limit: BATCH });
  if (!names.length) return;
  const { data: settings } = await db.from('app_settings').select('llm_model').eq('id', 1).single();
  const model = settings?.llm_model ?? 'gemini-3.1-flash-lite';
  const started = Date.now();
  let status = 0;
  let usage: unknown = null;
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(shopAiRequest(names.map(n => ({ id: n.hash, name: n.name, attrs: n.attrs ?? '' })))),
      signal: AbortSignal.timeout(50_000),
    });
    status = res.status;
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${JSON.stringify(body?.error?.message ?? body).slice(0, 300)}`);
    usage = body?.usageMetadata ?? null;
    const text = (body?.candidates?.[0]?.content?.parts ?? [])
      .filter((p: { thought?: boolean; text?: string }) => !p.thought && p.text)
      .map((p: { text: string }) => p.text).join('');
    const results = parseShopAi(text, names.map(n => n.hash));
    const tax = await loadTaxonomy();
    const byHash = new Map(names.map(n => [n.hash, n]));
    const rows = results.map(r => ({
      hash: r.id,
      input: `${byHash.get(r.id)?.name ?? ''} | ${byHash.get(r.id)?.attrs ?? ''}`.slice(0, 500),
      result: r,
      ai_key: aiKey(r, tax) ?? '',
      ai_title: aiTitle(r),
    }));
    const updated = await rpc<number>('shop_ai_apply', { p_rows: rows });
    await rpc('llm_log', { p_ads: names.length, p_checked: results.length, p_status: status, p_error: null, p_usage: usage, p_ms: Date.now() - started });
    console.log(`matched ${results.length}/${names.length} names, ${updated} shop items updated`);
  } catch (e) {
    console.error(e);
    await rpc('llm_log', { p_ads: names.length, p_checked: 0, p_status: status, p_error: `shop-match: ${String(e)}`.slice(0, 500), p_usage: usage, p_ms: Date.now() - started })
      .catch(err => console.error(err));
  }
}

/** ikman's phone model list, so AI-identified phones get the same keys as the rules give. */
async function loadTaxonomy(): Promise<Taxonomy> {
  const byBrand = new Map<string, { key: string; label: string; count: number; models: { key: string; label: string; count: number }[] }>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('model_taxonomy')
      .select('brand, brand_label, ikman_key, model_label, ad_count').order('brand').order('ikman_key').range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) {
      let b = byBrand.get(r.brand);
      if (!b) byBrand.set(r.brand, (b = { key: r.brand, label: r.brand_label, count: 0, models: [] }));
      b.models.push({ key: r.ikman_key, label: r.model_label, count: r.ad_count });
    }
    if (!data || data.length < 1000) break;
  }
  return new Taxonomy([...byBrand.values()]);
}
