# M2 pricing engine (3 Oct 2026)

Runs in Postgres (`supabase/migrations/2026100302*.sql`): `public.refresh_pricing()` every 10 minutes via pg_cron. `scraper/src/pricing.ts` is the unit-tested reference and the SQL mirrors it.

## Rules
- **Used phones only (owner decision).** Market prices come from used and refurbished ads only. Every ad, including ones listed "Brand New", is compared with the **used** median for the same brand + model + storage. Genuine new phones sit above it and never surface. "Brand New" ads priced like used phones (often used phones in "brand new condition") do surface; `deal_feed.condition = 'new'` lets the app badge them.
- **Clean sample:** active, priced, not defective / locked / replica / wanted / accessory.
- **One sample per shop per phone** (that shop's median asking price); private sellers count once per ad. Dealers repost the same phone 100+ times with prices nudged by a rupee: before this rule, two shops made up 250 of the 292 "Vivo Y93 128GB" ads and set the median.
- Drop prices outside 3× IQR fences, then need `app_settings.min_sample_size` (default 5) samples. Median / p25 / p75 use linear interpolation; mean trimmed 10% each side.
- **Feeds** (`listings.feed`): no price or no market → `none`; replica / not a phone → `none`; defective or locked → `damaged` by % below the clean median (Slightly low 10%, Low 30%, Very low 50%); more than 45% below → `suspicious`; otherwise the highest deal tier (Deal 10%, Great 20%, AAA 30%). All cutoffs come from `app_settings`.
- Products that lose their sample keep their last numbers with `sample_size = 0` and are ignored. (The approval prompt for this environment auto-cancels SQL with `delete`, so the functions avoid it.)

## Parity check (live data)
`computeStats` vs `recompute_price_stats()` on four real products: identical after switching SQL rounding to `numeric`. Postgres rounds `double` halves to even (99,922.5 → 99,922), JS rounds them up (99,923).

## First look at the results (7.8k ads, backfill ~35% done)
- 49 used products have a market price; 157 deals, 31 suspicious.
- Top deals are mostly Google Pixels and Redmis, 25–44% below the median. Many cheap Pixels in Sri Lanka are US carrier-locked or need patching. Those words are in the description, which only the ad-page pass reads, so expect some to move to Damaged as ad pages arrive.
- Dealers' reposts also repeat in the deal list (one Pixel 7 Pro at Rs 64,990 appears five times). The app should collapse identical shop + phone + price cards (M4).
- Small samples (5–7) are noisy. Raise `min_sample_size` in Settings if deals look off.

## Check it yourself (SQL editor)
```sql
select * from deal_review order by feed, pct_below_median desc limit 50;
select * from scrape_runs where kind = 'stats' order by id desc limit 3;
select public.refresh_pricing();  -- run now instead of waiting for the next 10-minute tick
```

## Update: private-seller market, lowest working price (Oct 2026)
- **Market price = what private sellers ask.** Shops ask ~9% more for the same phone (warranty, margin). Each refresh measures the shop markup per brand (median shop/private ratio over models with 5+ of each; overall when a brand has < 5 such models; clamped 1.00–1.25) and divides shop samples by it before the median. `price_stats.shop_markup`, and `shop_median` = what shops ask (shown on the ad page).
- **Lowest working price** (`price_stats.low_price`) = average of the clean samples between the 10th and 35th percentile (the cheapest 10% are mostly scams, typos and hidden faults); the 25th percentile when there are too few ads.
- **Deals are compared with the lowest working price by default** (`app_settings.price_basis = 'low'`); each account can switch to the typical price (`user_prefs.deal_settings.price_basis`). `my_feed` and alerts use the account's choice; `listings.pct_below_median` stays against the typical price (AI check selection, stats).
