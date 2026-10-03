# Dealz: ikman phone deals

A personal Android app that shows ikman.lk phone listings priced **below the market median** for the same phone, and sends a push notification when a new deal appears. The full spec is in [`docs/plan.md`](docs/plan.md).

| Path | What |
|---|---|
| `scraper/` | TypeScript (Node 22 / Deno, no dependencies): ikman page parsing, product identification, defect/replica rules, pricing tiers, polite crawler, CLI |
| `supabase/migrations/` | Postgres schema, ingest functions and pg_cron jobs (applied to project `erhrfqcbgjjepxiuupdj`) |
| `supabase/functions/crawl/` | Edge Function: one cron tick of backfill or ad-page crawling (imports `scraper/src`) |
| `app/` | Expo (React Native) app, built in the cloud with EAS |
| `.github/workflows/` | Manual-only (Actions unavailable on this account): CI tests, ikman probe, EAS build |
| `docs/m0-spike-findings.md` | What the M0 spike found about ikman |
| `docs/m2-pricing.md` | Pricing rules and first results |
| `docs/OWNER-SETUP.md` | Account steps only the owner can do |

## Scraper quick start
```bash
cd scraper
npm test                                   # parser/identification/defects/pricing tests
node src/cli.ts poll --pages 1             # newest ads with their product keys
node src/cli.ts spike --list-pages 5 --ad-pages 10 --out ../data/spike
node src/cli.ts taxonomy                   # refresh brand -> model list (taxonomy.json)
node src/cli.ts backfill --out ../data/backfill.jsonl
```

## Backfill: how to check on it (SQL editor)
```sql
select id, kind, status, pages, ads_seen, ads_new, errors, note from scrape_runs order by id desc limit 5;
select status, count(*), sum(total) from backfill_slices group by status;  -- queue of the running backfill
select * from crawl_lock;                                                  -- paused_until is set after a 403/429
select public.backfill_start();                                            -- start a backfill now
select * from scraper_health;                                              -- polls, new ads, backlog, pause, DB size
```
The Edge Function is deployed from `supabase/functions/crawl/index.ts` plus `scraper/src/*.ts` (same relative paths), with JWT verification off: it checks the `x-crawl-secret` header against the Vault secret `crawl_cron_secret`.

## Status
- [x] **M0** spike: done (see findings)
- [x] **M1** backfill runs on Supabase: pg_cron ticks every minute, the `crawl` Edge Function crawls ~45 s per tick (brand → condition → district → city slices), writing listings, products, taxonomy and price history. After the backfill, ad pages are fetched every 2nd minute (~8k/day) for descriptions, storage and defect checks. Weekly re-backfill on Monday 03:07 (Sri Lanka); ads it misses get re-checked and marked removed if gone.
- [x] **M2** pricing engine live in Postgres, refreshed every 10 min: used-phone market prices (one sample per shop), deal / suspicious / damaged tiers from `app_settings`, `deal_review` view for sanity checks. See [`docs/m2-pricing.md`](docs/m2-pricing.md).
- [x] Location filter backend: every ad has its district (town once its ad page is read); `location_options` view feeds the picker; default filter in `app_settings.feed_defaults.districts/towns`, alert filter in `notification_prefs.districts`.
- [x] **M3** fresh poll every `poll_interval_minutes` (default 5): newest 1–3 pages until nothing is new, ad pages of the new ads in the same run, then reprice. Expired ads → removed; ads in a feed re-checked daily (sold → removed); removed ads slimmed after 30 days. Health: `select * from scraper_health;`. Deleting old rows needs `supabase/manual/purge_old_data.sql` pasted once (see OWNER-SETUP).
- [ ] M4 app UI (design previews first) · [ ] M5 push · [ ] M6 LLM pass
