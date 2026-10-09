# Shop relay (Deno Deploy)

Reads the product feeds of shops that block requests from Supabase's servers (`shops.via = 'relay'`)
and hands the raw items to the `shop-relay` Supabase function, which matches and stores them like
every other shop. It holds no database key, only `RELAY_SECRET`.

Moving a shop to the relay, or back, is one database change: `update shops set via = 'relay' where id = '…'`.

## Setup (once)

1. Make a long random secret (32+ characters, e.g. from a password manager). Don't share it anywhere else.
2. Supabase dashboard → Edge Functions → Secrets → add `RELAY_SECRET` = that value.
3. dash.deno.com → sign in with GitHub → New Project → pick the `Dealz` repo, branch `main`,
   entrypoint `relay/main.ts` (no build step).
4. In the Deno Deploy project → Settings → Environment Variables → add `RELAY_SECRET` = the same value.

The relay runs every 4 hours (the free plan bills memory time) (Deno Deploy → project → Cron shows the runs and logs). Each shop
is read once a day, at most 3 shops per run, 3 s or more between requests, robots.txt respected.
