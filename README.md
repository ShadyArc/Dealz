# Dealz

An Android app for Sri Lanka that finds **used phones and graphics cards on ikman.lk priced below what the same item usually sells for**, flags damaged, locked and fake ones, and compares **brand-new prices across 22 shop websites**. New deals arrive as push notifications.

**Stop scrolling ikman.** Dealz watches every phone and graphics card ad around the clock, works out what each one should cost, and tells you the moment a real bargain is posted. Broken, locked and too-good-to-be-true ads are sorted out for you, so you only call the sellers worth calling.

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/deals.png" width="160" alt="Deals tab: ads ranked by how far below market they are" /><br /><sub><b>Deals</b><br />Ranked by how far below market</sub></td>
    <td align="center"><img src="docs/screenshots/ad-page.png" width="160" alt="Ad page: this ad's price against the usual market range and shop prices" /><br /><sub><b>Ad page</b><br />This price vs the market</sub></td>
    <td align="center"><img src="docs/screenshots/damaged.png" width="160" alt="Damaged tab: faulty phones with their faults listed, priced against working ones" /><br /><sub><b>Damaged</b><br />Faults named, priced fairly</sub></td>
    <td align="center"><img src="docs/screenshots/shops.png" width="160" alt="Shops tab: brand-new prices across shop websites, cheapest first" /><br /><sub><b>Shops</b><br />New prices, cheapest first</sub></td>
    <td align="center"><img src="docs/screenshots/settings.png" width="160" alt="Settings: your own deal levels by price cut and rupee saving" /><br /><sub><b>Settings</b><br />Your own deal levels</sub></td>
  </tr>
</table>

The app is built with Expo (React Native) and runs on Supabase (Postgres, pg_cron, Edge Functions). Releases go out through ArkStore and over-the-air updates. The original spec is in [`docs/plan.md`](docs/plan.md).

## Features

### Deals (main tab)
- Every phone ad on ikman (about 55,000 active), plus ikman's **VGA Cards** section (about 700 graphics cards), read politely around the clock.
- A **Phones | Graphics cards** switch at the top of Deals and Damaged.
- Each ad is matched to a product:
  - phones: brand, model and storage, e.g. *iPhone 13 Pro 256 GB*;
  - graphics cards: chip and memory, e.g. *RTX 3060 12 GB*. The board maker (ASUS, MSI, Zotac…) doesn't split the price.
- Each ad is compared with that product's **market price** from private sellers:
  - the market price is the lowest working price by default, or the typical (median) price;
  - each shop counts once;
  - shop prices are scaled down by the measured shop markup.
- **Levels:** Deal, Great and AAA, each needing a % cut **and** a minimum rupee saving.
  - Phones and graphics cards have separate levels, because cards are cheaper.
  - Ads that are too cheap to be true go to **Suspicious**.
- Deal cards show the % and rupee gap, tags like "Screen replaced", and one card per shop + phone + price, so a shop that reposts doesn't fill the list.
- **Filters:** district or town, brand (phones), and price range. Sort by newest, biggest gap or price.
- **Search** finds any ad by title and shows its price against the market.

### Damaged
- Faulty, locked or for-parts ads, ranked by how far below the working price they are.
- Faults use **one fixed list** with set severities, so the same problem always reads the same way:
  - **phones:** screen cracked vs back glass cracked, display fault, Face ID, Touch ID, cameras, SIM/network, charging, weak battery, won't turn on, board fault, water damage…;
  - **locks:** iCloud locked, iCloud bypassed (WiFi only), MDM, Google/FRP, carrier locked, blacklisted IMEI;
  - **graphics cards:** dead/no output, artifacts, crashes, overheating, power issue, VRAM fault, fan fault, physical damage.
- "Won't turn on" is only for a phone that is itself dead. A part that doesn't work is named as that part.
- Replaced parts ("display replaced") are notes, not faults.
- **Two checks:**
  1. Keyword rules read the title and description first.
  2. Then an **AI check** (Google Gemini) reads the full description, including Sinhala and Singlish. Its verdict replaces the keyword one. Ads in the feeds are checked first.
- A setting chooses which severity sends an ad to Damaged; milder faults stay in Deals, tagged.

### Ad page
- Photos, the full description, faults and notes, specs, and posting date.
- For graphics cards: chip, memory and card maker.
- **Market price:**
  - the typical range and how many sellers it's based on;
  - phones also show what shops usually ask.
- **Contact the seller** from the bottom bar. The seller's number is fetched live from ikman and **never stored**.

### Shops
- Brand-new prices from **22 shop websites**: Apple Mall, BuyZone, Celltronics, Dialcom, Doctor Mobile, Francium, Future World, Gadget City, GenArc, Genius Mobile, iDealz, iPlanet, iSpot, iStore, Luxury X, MyMemory, Nastars, SimplyTek, TechSparrow, Toyo.lk, Wish.lk and X-Mobile.
- Categories: phones, tablets, laptops, watches, audio, cameras and gaming.
- The same product across shops is compared cheapest first, with "Rs X more than cheapest" under each other offer.
  - Storage and RAM variants are compared separately.
  - Typo and deposit prices are ignored.
- How shop sites are read:
  - shop feeds (WooCommerce, Shopify) where available;
  - otherwise product pages (schema.org data);
  - always following each site's robots.txt.
- Product names are matched by rules plus **AI matching** (each name is asked once). Admins can split or merge products.
- For phones, the used price on ikman is shown next to the shop prices.
- **Watch a product** to get an alert when it gets cheaper.

### Alerts
- Push notifications for new deals and price drops, sent after the ad page and AI check are done.
- Your own settings:
  - lowest level;
  - districts;
  - price limit;
  - price drops on or off;
  - include Suspicious or Damaged;
  - **graphics card deals too** (off by default).
- **Timing:** instantly, bundled every 15 min or hourly, or a daily 7 PM roundup. More than 3 at once arrive as one summary.

### Accounts and settings
- **Google sign-in.** Deal levels, alerts and feed defaults follow your account.
- **Settings** are split and marked:
  - **Phones and graphics cards:** compare basis, Suspicious cutoff, Damaged levels.
  - **Phones:** deal levels, show locked phones.
  - **Graphics cards:** deal levels.
- **Admin-only:** scan interval, pause scanning, minimum sellers for a market price, shop status and "Check shop matches".
- "Check for updates" in Settings, plus a default district.

## How it runs

| Part | What it does |
|---|---|
| `crawl` Edge Function + pg_cron | **Backfill:** every phone ad, sliced brand → condition → district → town to get past ikman's 400-page cap. Re-runs weekly. |
| | **Poll:** every 5 min, the newest pages plus the newest graphics card page, then ad pages for new ads. |
| | **Graphics card sweep:** all VGA Cards pages once a day. |
| | **Details:** descriptions and storage for ads in the feeds. |
| | One request at a time, a 2.5–4 s gap, robots.txt-allowed URLs only, and a 1 h pause after any 403 or 429. |
| Postgres functions | Ingest, product matching, market prices (`refresh_pricing`, at most every 5 min), scoring into feeds, the `my_feed` view (per-account levels), and `notify_deals` (alerts via Expo push). |
| `llm-check` Edge Function | The AI fault check: up to 10 ads per Gemini call, one call per kind (phones and graphics cards), with a daily cap. Log: `llm_calls`. |
| `shop-prices` Edge Function | Reads shop websites on a schedule, each shop once a day. |
| `relay/` (Deno Deploy) | Reads the 3 Shopify shops that block Supabase's servers, then sends the raw items to `shop-relay`. It holds only `RELAY_SECRET`, never a database key. |
| `shop-match` Edge Function | AI matching of shop product names to products. |
| `seller-contact` Edge Function | Fetches a seller's number live for the ad page, without storing it. |
| `site/` | Home page, privacy policy and terms (for Google sign-in and ArkStore). |

**Privacy:** seller names and phone numbers are never stored. The Supabase service key never goes in the app or the repo. Secrets live only in the Supabase, Deno Deploy and EAS dashboards.

## Repo layout

| Path | What |
|---|---|
| `scraper/` | TypeScript shared by Node and Deno, with no dependencies. Covers ikman parsing, product identification (`identify.ts`, `gpu.ts`), the fault lists (`faults.ts`), keyword rules (`defects.ts`), AI request and parse (`llm.ts`), shop readers (`shops.ts`, `shoppages.ts`, `robots.ts`), the polite fetcher, the CLI and the tests. |
| `supabase/migrations/` | Schema, ingest, pricing, feeds, alerts and cron jobs (project `erhrfqcbgjjepxiuupdj`). |
| `supabase/functions/` | Edge Functions: `crawl`, `llm-check`, `shop-prices`, `shop-relay`, `shop-match`, `seller-contact`. |
| `relay/` | Deno Deploy relay for shops that block Supabase ([setup](relay/README.md)). |
| `app/` | The Expo app (Expo Router). Built with EAS; OTA updates on the `preview` channel. |
| `site/` | Public website pages. |
| `tools/shop-coverage/` | Scripts used to check which shop sites can be read ([results](docs/shop-coverage.md)). |
| `fastlane/`, `release-notes/` | Store metadata and release notes (ArkStore). |
| `.github/workflows/` | Manual-only (Actions is off on this account): CI, ikman probe, EAS build, release. |
| `docs/` | [Plan](docs/plan.md), [M0 findings](docs/m0-spike-findings.md), [pricing](docs/m2-pricing.md), [shop coverage](docs/shop-coverage.md), [owner setup](docs/OWNER-SETUP.md). |

## Development

```bash
cd scraper && npm test                     # parser, identification, faults, GPUs, AI parsing, shops
node src/cli.ts poll --pages 1             # newest ads with their product keys
node src/cli.ts taxonomy                   # refresh the brand -> model list

cd app && npx tsc --noEmit && npx expo lint
npx eas-cli update --channel preview --environment preview --platform android --message "…"   # OTA update
```

Edge Functions are deployed with their `scraper/src` imports at the same relative paths. `crawl` and `llm-check` have JWT verification off and check the `x-crawl-secret` header against the Vault secret `crawl_cron_secret`.

## Checking on it (SQL editor)

```sql
select * from scraper_health;                                                       -- polls, new ads, backlog, pause, DB size
select id, kind, started_at, errors, note from scrape_runs order by id desc limit 10;
select * from crawl_lock;                                                           -- paused_until is set after a 403/429
select at, ads, checked, status, error from llm_calls order by id desc limit 10;    -- AI check
select feed, category_id, count(*) from listings where status = 'active' group by 1, 2;
select name, via, last_read_at, item_count, last_error from shops order by name;    -- shop readers
```

## Milestones

- [x] **M0** spike: ikman reachable, page data mapped.
- [x] **M1** backfill on Supabase.
- [x] **M2** pricing engine.
- [x] **M3** 5-minute poll, sold and removed tracking, cleanup.
- [x] **M4** app: Deals, Damaged, Alerts, Settings, search, ad page.
- [x] **M5** push alerts.
- [x] **M6** AI description check.
- [x] Accounts and Google sign-in; per-account levels; ArkStore releases (v1.3.0).
- [x] Shops tab: 22 shops, AI matching, watch for price drops, Deno Deploy relay.
- [x] Fault check v2: fixed fault list, bypassed phones, back glass vs screen.
- [x] Graphics cards: ikman VGA Cards, chip + memory pricing, GPU faults, their own deal levels.
- [ ] Graphics card prices from shops in the Shops tab.
