// seller-contact: the "Show number" button on the ad page. Reads the seller's phone numbers from
// the live ikman ad at that moment and returns them to the signed-in user. Nothing is stored or
// logged: no number, no name. Only the time of each lookup is kept (per user), for the rate limit.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { extractInitialData } from '../../../scraper/src/extract.ts';

const PER_HOUR = 30;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth } = await db.auth.getUser(jwt);
  const user = auth?.user;
  if (!user) return reply({ error: 'sign in' }, 401);

  const { id } = await req.json().catch(() => ({})) as { id?: string };
  if (!id || !/^[0-9a-f]{24}$/.test(id)) return reply({ error: 'bad id' }, 400);

  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from('contact_lookups').select('*', { count: 'exact', head: true })
    .eq('user_id', user.id).gte('at', since);
  if ((count ?? 0) >= PER_HOUR) return reply({ error: 'limit' }, 429);

  const { data: ad } = await db.from('listings').select('url').eq('id', id).maybeSingle();
  const url = ad?.url as string | undefined;
  if (!url || !url.startsWith('https://ikman.lk/en/ad/')) return reply({ error: 'not found' }, 404);

  await db.from('contact_lookups').insert({ user_id: user.id });
  await db.from('contact_lookups').delete().eq('user_id', user.id).lt('at', new Date(Date.now() - 86400_000).toISOString());

  let res: Response;
  try {
    res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' }, signal: AbortSignal.timeout(12000) });
  } catch {
    return reply({ error: 'unreachable' }, 502);
  }
  if (res.status === 404 || res.status === 410) return reply({ error: 'gone' }, 410);
  if (!res.ok) return reply({ error: 'unreachable' }, 502);
  try {
    const card = extractInitialData(await res.text())?.adDetail?.data?.ad?.contactCard;
    const numbers = ((card?.phoneNumbers ?? []) as { number?: string; verified?: boolean }[])
      .map(p => ({ number: String(p.number ?? '').replace(/[^\d+]/g, ''), verified: !!p.verified }))
      .filter(p => p.number.length >= 9)
      .slice(0, 3);
    return reply({ numbers, chat: !!card?.chatEnabled });
  } catch {
    return reply({ error: 'unreachable' }, 502);
  }
});
