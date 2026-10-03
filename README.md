# Dealz: ikman phone deals

A personal Android app that shows ikman.lk phone listings priced **below the market median** for the same phone, and sends a push notification when a new deal appears. The full spec is in [`docs/plan.md`](docs/plan.md).

| Path | What |
|---|---|
| `scraper/` | TypeScript (Node 22 / Deno, no dependencies): ikman page parsing, product identification, defect/replica rules, pricing tiers, polite crawler, CLI |
| `supabase/migrations/` | Postgres schema (applied to project `erhrfqcbgjjepxiuupdj`) |
| `app/` | Expo (React Native) app, built in the cloud with EAS |
| `.github/workflows/` | Manual-only (Actions unavailable on this account): CI tests, ikman probe, EAS build |
| `docs/m0-spike-findings.md` | What the M0 spike found about ikman |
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

## Status
- [x] **M0** spike: done (see findings)
- [~] **M1** schema applied, crawler and slicing done. Next: DB writer and the backfill job on GitHub Actions.
- [~] **M2** pricing and defect rules done and tested. Next: stats job and a review CSV.
- [ ] M3 poll Edge Function + pg_cron · [ ] M4 app UI (design previews first) · [ ] M5 push · [ ] M6 LLM pass
