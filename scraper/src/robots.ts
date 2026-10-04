// robots.txt: the "*" group's rule for a path (longest match wins, Allow wins ties) and its
// crawl delay. Shared by the shop readers (Supabase function and the relay).

export function robotsRule(txt: string, path: string): { blocked: boolean; delay: number } {
  const groups: { uas: string[]; rules: { allow: boolean; pat: string }[]; delay: number }[] = [];
  let cur: (typeof groups)[number] | null = null;
  let lastUa = false;
  for (const raw of txt.split('\n')) {
    const l = raw.replace(/#.*/, '').trim();
    const i = l.indexOf(':');
    if (i < 0) continue;
    const k = l.slice(0, i).trim().toLowerCase(), v = l.slice(i + 1).trim();
    if (k === 'user-agent') {
      if (!lastUa) groups.push(cur = { uas: [], rules: [], delay: 0 });
      cur!.uas.push(v.toLowerCase());
      lastUa = true;
      continue;
    }
    lastUa = false;
    if (!cur) continue;
    if ((k === 'allow' || k === 'disallow') && v) cur.rules.push({ allow: k === 'allow', pat: v });
    if (k === 'crawl-delay') cur.delay = Number(v) || 0;
  }
  const mine = groups.filter(g => g.uas.includes('*'));
  const toRe = (p: string) => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
  let best: { allow: boolean; pat: string } | null = null;
  for (const r of mine.flatMap(g => g.rules)) {
    if (toRe(r.pat).test(path) && (!best || r.pat.length > best.pat.length || (r.pat.length === best.pat.length && r.allow))) best = r;
  }
  return { blocked: !!best && !best.allow, delay: Math.max(0, ...mine.map(g => g.delay)) };
}

/** GET with a retry on 429 / 5xx: waits as long as Retry-After asks (10 s, then 30 s, at most 60 s). */
export async function politeFetch(url: string, ua: string, extra: Record<string, string> = {}): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': ua, 'Accept-Language': 'en', ...extra }, signal: AbortSignal.timeout(30000) });
    if ((res.status !== 429 && res.status < 500) || attempt >= 2) return res;
    await res.body?.cancel();
    const after = Number(res.headers.get('retry-after'));
    await new Promise(r => setTimeout(r, Math.min(60, after > 0 ? after : attempt === 0 ? 10 : 30) * 1000));
  }
}
