// llm-check: one pg_cron tick of the M6 description check. Takes up to 10 ads that need it
// (public.llm_next decides which, and enforces the daily cap / backoff), asks Gemini once,
// stores the verdicts (public.llm_apply). Called by public.llm_invoke() with x-crawl-secret;
// answers at once and works in the background, because pg_net doesn't wait long.
// Needs the Edge Function secret GEMINI_API_KEY; the model comes from app_settings.llm_model.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { type AdKind, kindOf, type LlmAd, parseVerdicts, requestBody, verdictRow } from '../../../scraper/src/llm.ts';

const BATCH = 10;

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

  EdgeRuntime.waitUntil(check(key).catch(e => console.error(e)));
  return new Response('started', { status: 202 });
});

async function check(key: string) {
  const next = await rpc<{ model: string; ads: LlmAd[] } | null>('llm_next', { p_limit: BATCH });
  if (!next?.ads?.length) return;
  // phones and graphics cards have different fault lists: one request per kind
  for (const kind of ['phone', 'gpu'] as AdKind[]) {
    const ads = next.ads.filter(a => kindOf(a) === kind);
    if (ads.length) await checkBatch(key, next.model, ads, kind);
  }
}

async function checkBatch(key: string, model: string, ads: LlmAd[], kind: AdKind) {
  const ids = ads.map(a => a.id);
  const started = Date.now();
  let status = 0;
  let usage: unknown = null;
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(requestBody(ads, kind)),
        signal: AbortSignal.timeout(50_000),
      },
    );
    status = res.status;
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${JSON.stringify(body?.error?.message ?? body).slice(0, 300)}`);
    usage = body?.usageMetadata ?? null;
    const text = (body?.candidates?.[0]?.content?.parts ?? [])
      .filter((p: { thought?: boolean; text?: string }) => !p.thought && p.text)
      .map((p: { text: string }) => p.text).join('');
    const verdicts = parseVerdicts(text, ids, kind);
    await rpc('llm_apply', { p_rows: verdicts.map(v => verdictRow(v, kind)) });
    await rpc('llm_log', { p_ads: ids.length, p_checked: verdicts.length, p_status: status, p_error: null, p_usage: usage, p_ms: Date.now() - started });
    console.log(`checked ${verdicts.length}/${ids.length} ${kind} ads in ${Date.now() - started} ms`);
  } catch (e) {
    console.error(e);
    await rpc('llm_log', { p_ads: ids.length, p_checked: 0, p_status: status, p_error: String(e).slice(0, 500), p_usage: usage, p_ms: Date.now() - started })
      .catch(err => console.error(err));
  }
}
