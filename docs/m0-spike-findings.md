# M0 spike findings (3 Oct 2026)

Run from a Claude Code cloud session, which **can** reach ikman.lk. The plan's "laptop-only" spike is done.

## Answers to the UNVERIFIED items

| Question | Answer |
|---|---|
| Embedded JSON (`window.initialData`) on phone pages? | **Yes**, on both list and ad pages. No HTML parsing needed. |
| Pagination depth | **Capped at page 400** (10,000 ads per slice). `?page=401+` silently returns page 1. |
| Model URL slices | Work for older models whose ikman key has a brand prefix (`apple-iphone-13` → `/apple/iphone-13`). **Newer keys without a prefix (`iphone-16`, `iphone-17-pro-max`) return a 500.** Model slices are therefore not used. |
| Condition / district / city slices | All work: `/en/ads/c/{location}/mobile-phones/{used,new,refurbished}/{brand}`. |
| Blocking from cloud IPs | **Not blocked** from the Claude cloud container or from **Supabase Edge Functions** (probe function `ikman-probe`, 3 pages, HTTP 200, full JSON). GitHub Actions is checked by the `ikman probe` workflow. ~250 requests at one per 2.5–4 s caused no 403/429. |
| Edge Function limits | Fresh poll (2–3 pages) takes a few seconds, well inside limits. A full backfill (~2,200 list pages + ad pages) does not fit; run it on GitHub Actions. |
| robots.txt | ClaudeBot and other AI crawlers are explicitly `Allow: /`. For everyone: no `sort/filters/query/type/c/account` params and no `--` paths. Only `?page=` is used. |

## What the data looks like

**List page** (`serp.ads.data`): 25 ads plus 1–2 pinned `topAds`, `paginationData {total, pageSize, activePage}`, filter taxonomy (brand → model tree **only on brand pages**; condition counts), and the full location tree (district → cities).
Per ad: `id` (24-hex), `slug`, `title` (auto-built `Brand Model [Edition] (Condition)`), `price` ("Rs 123,900"), `location`, `details` chips, image ids + `https://i.ikman-st.com` base, `isMember / isAuthDealer / isVerified / isFeaturedAd / isTopAd / isUrgentAd`, `shopName`, `membershipLevel`, `adType`, `timeStamp` ("8 days"), `lastBumpUpDate`.

**Ad page** (`adDetail.data.ad`): full `description` (English/Sinhala/Singlish), `properties` (Condition, Brand, Model with `value_key`, Storage `memory`, RAM, OS, Network, Features, Display), `money {amount, negotiable}`, `adDate` (exact ISO time), `deactivates` (expiry, ~60 days), `statistics.views`, location city + district, images.
It also has `contactCard` (seller name + phone numbers). **We never store it**; `sanitize.ts` strips it from anything saved.

## Identification quality (real sample)

- Taxonomy: 62 brands, 1,870 models, built from the brand pages (`scraper/taxonomy.json`).
- **Model identified from the title alone: 95%** (293 of 307), and **39/39 agreed** with the ad page's structured Model.
- The misses are models missing from ikman's dropdown (the seller picked "Other model"). They now fall back to a model key derived from the title (`modelSource: 'title'`).
- **Storage from title/slug alone: ~45–58%.** With the ad page: 37/40 (93%). So the ad page is fetched for new ads (needed for defect checks anyway), and the backfill fetches ad pages gradually.
- **Seller dropdowns contradict titles sometimes**: e.g. title "iPhone 14 Pro Max 128GB" with Storage = 256 GB, and "Vivo Y85 6GB/128GB" with Storage = 64 GB. RAM dropdowns are often nonsense (12 GB on an iPhone 13 Pro). Rule: **title/slug storage wins; the dropdown only fills gaps.**
- Multi-variant dealer ads ("128GB/256GB") get no storage, so they're excluded from scoring.

## Defect rules check

On 40 sampled ad pages, rules flagged a cracked screen and a Face ID issue (both true), plus one false "wanted" from a shop blurb ("Looking for the best deals?"). That was fixed: wanted/accessory rules now look at the **title only**. Real wanted ads also have `adType = to_buy`.

## Backfill plan (validated with a dry run)

Recursive slicing so no slice exceeds 10,000 ads: **brand → condition → district → city**. Example: Apple (28k) → used (22k) → Colombo (10,964) → Nugegoda, Maharagama, … The dry run visited every slice without errors.
Estimated cost: ~2,300 list requests ≈ 2–2.5 h at ~3.5 s per request. Run it on GitHub Actions (6 h job limit). Ad pages for the backlog: ~54k, so fetch them gradually (e.g. 3–5k per day, newest first).

## Fresh-poll plan

`/en/ads/sri-lanka/mobile-phones` pages 1–2 every N minutes (newest first; bumped ads also resurface here). Skip ids already seen, fetch the ad page for new ones, classify, score, push. Runs as a Supabase Edge Function triggered by pg_cron.
