# ikman Deals — Full Project Plan (hand-off for Claude Code)

## 0. How to use this document
Paste this whole file into a new Claude Code session and say: "Read this plan, then start with Milestone 0/1." Everything here comes from the owner's requirements plus a feasibility research pass (Oct 2026). Items marked **UNVERIFIED** must be tested early.

## 1. Goal (owner's words, organised)
- Build a **proper Android APK** (not required to match the owner's usual stack; use the best tool for the job).
- The app shows **ikman.lk marketplace phone listings that are good deals**, so the owner can buy them. It should look like ikman, but be the "modified" version: **only cheap deals** (priced below the market average for that phone).
- Scrape ikman (originally via Apify) to **collect all data** for phones (Apple, Samsung, etc.).
- Ads that name the same product in **different naming styles** must be **identified and grouped properly** as one product.
- Compute the **average price per product**. When calculating it, **exclude ads whose name or description says the phone has issues** (defective phones are not "normal" and must not drag the average down).
- Show only ads priced **below that average** in the app.
- **Filters**: category filter (phones only for now, designed so other categories like laptops can be added later), plus brand, model, price, etc.
- **Record all data** so the owner can rebuild and **upgrade the experience with nicer, modern screens** (ikman's UI is considered old and bad).
- Tapping an ad opens a **detail screen like ikman's**: full description, specs, etc. For the **phone number**: show it only if appropriate (see Legal section; recommendation is NOT to store/show it) and **always provide a way to find/open the original ad on ikman**.
- **Notify the owner by push notification when a new deal appears** on ikman, as fast as possible, even when the app is closed.
- Development constraint: the owner will be in Galle for 2 days **without a laptop**, working only from a phone with Claude. So everything after one-time setup must be doable via chat from a phone (cloud builds, cloud scraping, no local servers).

## 2. Verdict from research
**Feasible.** Ikman pages are server-rendered public HTML with no login, ~52,563 phone ads at time of research, 25 ads per page. Apify has ikman actors, but they are expensive and lack descriptions, so a **custom scraper is the recommended approach**.

### Key findings
- Listing URL pattern: `https://ikman.lk/en/ads/{location}/{category}` e.g. `/en/ads/sri-lanka/mobile-phones`; brand/model slices exist: `/en/ads/sri-lanka/mobile-phones/apple`, `/en/ads/sri-lanka/mobile-phones/apple/iphone-13-pro`; condition slices: `/en/ads/c/sri-lanka/mobile-phones/used/apple/iphone-13-pro`; district slices e.g. `/en/ads/colombo/mobile-phones`.
- Default listing order is newest first, with "Top/Featured/Bump" ads pinned near the top. Each list item gives: title, price, location, member flag, posted-ago label, a few attribute chips (e.g. "5000 mAh | 5G"), image, ad URL.
- Ad detail page has **structured fields**: Condition, Brand, Model, Edition (free text e.g. "256GB 5G"), Operating System, RAM, Storage, Cameras, Network, SIMs, Features, plus full **Description**, exact "Posted on" timestamp, view count, seller name, and phone (gated behind a tap but present in the page). Titles look auto-built as `Brand Model Edition (Condition)`.
- Ikman embeds structured JSON on pages (`window.initialData`) per a community scraper repo (https://github.com/randikabanura/ikman-scraper); parse that when present instead of scraping HTML. **UNVERIFIED for phone pages.**
- robots.txt (https://ikman.lk/robots.txt): ad and listing pages are crawlable, but URLs with query params like `sort`, `filters`, `query`, `phones`, `nearby`, `similar`, `type`, etc. are disallowed, plus `/*--*`. Do NOT use those params. Use path-based slices and plain pagination only (`page` is not listed).
- Terms (https://ikman.lk/en/terms): material may not be copied, reproduced, republished, stored or distributed without written permission from Saltside Technologies AB. No public API found. Contact: support@ikman.lk.
- Apify actors: `logiover/ikman-lk-scraper` (from $9.50 per 1,000 results, no description field, 1 user) and `fmntec/my-actor-3` (from $3 per 1,000, also no description). A full snapshot of ~52.5k ads would cost roughly $500 and $160 respectively; free plan is $5/month. **Decision: do not depend on Apify.** Optionally use it only for a one-off test.
- Ikman has built-in Saved Search with daily email + optional push, but no "below market price" logic. That is the app's added value.
- Replica/clone phones are listed (example: an "iPhone 17 Air 512GB AAA REPLICA" at Rs 45,000). Must be filtered or they will look like deals and pollute medians.
- **UNVERIFIED:** how deep pagination goes (a test fetch of `?page=1500` appeared to return page 1 again). If depth is capped, slice by brand → model → condition → district.
- **UNVERIFIED:** whether ikman blocks cloud/datacenter IPs (Apify docs say a plain datacenter proxy is enough, and aggressive crawling gets rate-limited).

## 3. Architecture (recommended)
```
 Scheduler (Supabase pg_cron / cron)  ──►  Scraper (Edge Function, or GitHub Actions / small VPS fallback)
      │                                          │
      │  every ~5 min: newest pages              │  parse list → upsert listings → score → defect check
      │  daily/weekly: full backfill             ▼
      │                                    Supabase Postgres  (listings, products, price_history, ...)
      │                                          │
      └─────────── deal found ──► Expo Push API ─┴──► Android phone (FCM)  ◄── Expo app reads from Supabase
```
- **Backend/DB:** Supabase (Postgres, Edge Functions, pg_cron, RLS). Supabase connector tools are available in Claude sessions, so tables and functions can be created from a phone chat.
- **Scraper language:** TypeScript (Deno/Edge Function) or Python/Go if run on GitHub Actions/VPS. Pick TypeScript for Edge Function simplicity; verify execution-time limits **(UNVERIFIED)**. If limits or IP blocks hurt, move scraper to GitHub Actions cron or a cheap VPS, writing to the same Supabase DB.
- **Mobile app:** **Expo (React Native) + EAS Build** for cloud APK builds (no Android SDK needed) and OTA updates (EAS Update) so JS changes ship without rebuilding the APK. Alternatives considered: Flutter (slower iteration without a laptop), native Kotlin (heaviest).
- **Push:** Expo Push Notifications over FCM. Needs a Firebase project + `google-services.json` once.
- **Defect/NLP:** keyword rules first, then an LLM (Claude API) pass on only the candidate deals (few hundred/day) for English/Sinhala/Singlish descriptions.

## 4. Data model (starting point)
- `listings`: id (ikman ad id/slug), url, title, category, brand, model, edition_raw, storage_gb, ram_gb, condition (new/used), price_lkr, location_city, location_district, is_member, is_featured, posted_at, first_seen_at, last_seen_at, view_count, description (see Legal), attrs jsonb, raw jsonb, status (active/removed), product_id (fk), flags (defect/replica/suspicious), defect_reasons text[], deal_score, pct_below_median.
- `products`: id, category, brand, model_canonical, storage_gb, condition_class, aliases text[]; unique on (brand, model_canonical, storage_gb, condition_class).
- `price_stats`: product_id, computed_at, sample_size, median, p25, p75, trimmed_mean (computed from clean ads only).
- `price_history`: listing_id, seen_at, price_lkr (detect price drops and removed/sold ads).
- `devices`: expo_push_token, created_at, prefs jsonb (brands, models, min % below, max price).
- `notifications_sent`: listing_id, device_id, sent_at (dedupe).
- Categories table/enum so laptops etc. can be added later.
- `app_settings` (single row for the personal build, keyed by owner/device): deal_tiers jsonb (name + min_pct_below), suspicious_cutoff_pct, damaged_tiers jsonb, show_locked bool, poll_interval_minutes, scanning_paused bool, last_poll_at, notification prefs jsonb, feed defaults jsonb, llm_enabled bool, llm_daily_cap, theme/density. The scraper reads this table on every run, so changes apply without redeploying.
- Do NOT store seller phone numbers or names (see Legal).

## 5. Product identification (naming styles → one product)
1. Prefer ikman's own fields: **Brand + Model** (from ad page/breadcrumbs) and **Storage/RAM** fields. These come from a dropdown taxonomy, so they're far cleaner than free text.
2. For list-only data, parse the title: `Brand Model [Edition] (Condition)`. Edition is free text ("256", "256GB 5G", "12/256GB", "5G/256GB"); normalise with regex into storage_gb / ram_gb.
3. Canonicalise models with an alias table (e.g. "iphone13pro", "i phone 13 Pro", Sinhala/Singlish spellings → `iPhone 13 Pro`). Seed from ikman's brand/model slugs. Unknown models: log to a review queue; optionally LLM-assisted mapping with human-approved aliases.
4. Product key = (brand, model_canonical, storage_gb, condition_class). Missing storage → fetch the ad page; if still unknown, exclude from deal scoring rather than guess.
5. Be wary of seller-entered specs being nonsense (e.g. odd mAh/chipset chips on an iPhone). Don't trust attribute chips for identification.

## 6. Price and deal logic
- Use the **median** (and p25/p75), not the mean, per product. Optionally trimmed mean for display.
- Compute stats only from **clean** ads: not flagged defective, not replica, not wildly out of range, not duplicates, not "wanted" ads, and condition-matched (used vs brand new separately).
- Minimum sample size per product (start at 5 clean ads). Below that: "not enough data", never a deal.
- **Deal levels are user-configurable (owner decision).** Named tiers, each with a minimum "% below clean median". Defaults: **Deal ≥10%**, **Great ≥20%**, **AAA ≥30%**. The owner can rename, add, remove and re-set them in Settings (see 10b). An ad gets the highest tier it qualifies for.
- **Suspicious cutoff** (default >45% below median, also configurable): ads beyond it are NOT shown as deals; they appear in a separate "Suspicious" list with a warning, because extremely cheap is often scam/replica/locked.
- Deal tiers apply only to ads NOT flagged defective. Flagged ads go to the Damaged tab (section 7).
- Ignore "price on call", Rs 1, Rs 123456-type placeholder prices, and prices in different currencies.
- Cross-check ceiling: "Brand New" median for the same model should exceed the used median; flag inversions.
- Consider signals: view_count (low views + cheap = fresh), member/dealer vs individual, posted_at age, ad refreshed/bumped.
- Be honest in the UI: asking prices ≠ sale prices; show the median, sample size and "x% below asking median".

## 7. Defect / bad-ad detection
Applied to title + description (English, Sinhala, Singlish). Two uses: (a) exclude from median, (b) hide or badge deals.
- Defect keywords (examples, extend): cracked, broken screen, display issue/line/dead pixels, no display, dead, not working, not charging, charging problem, battery issue/low battery health, face id not working/issue, touch problem, ghost touch, camera issue, speaker/mic issue, no network/sim problem, IMEI issue, water damage, board issue, for parts/spares, repair needed, motherboard, hang/boot loop.
- Locks/legal: iCloud locked, ID locked, activation lock, MDM, FRP, network locked, blacklisted, "bill not available" (flag softly), stolen-looking phrasing.
- Replica/fake: replica, copy, clone, AAA, first copy, master copy, dummy, "A+ copy", Kirin on an iPhone, etc.
- Non-phone/accessory/"wanted" ads: case, cover, charger, spare part, "looking for", exchange-only.
- Parts/repair taxonomy so "original display & battery replacement" is a soft note, not a defect.
- Process: rules on title for all ads; fetch full ad page + rules + LLM classification only for **candidate deals** and a sample of the lowest price quartile per product; then recompute medians excluding flagged ads (iterate once).
- Store `defect_reasons` and `defect_severity` so the UI can say why an ad was flagged.
- **Damaged tab (owner decision):** defective ads are NEVER mixed into the main Deals feed. They live in a separate **Damaged** tab, categorised by how low the price is compared with the **clean (non-defective) median of the same product**: **Slightly low**, **Low**, **Very low**. Default cutoffs: slightly low = 10–30% below, low = 30–50% below, very low = 50%+ below; all editable in Settings (10b). A segmented control at the top of the tab switches between the three levels.
  - *Interpretation note:* the owner asked for "very low, low and slightly low" categories for defective ads; this plan reads that as price-vs-clean-median levels. Each damaged card also shows a separate defect-severity chip (minor / major / critical, e.g. low battery health = minor, cracked screen = major, dead board = critical) plus the specific reasons. Confirm with the owner if they meant severity instead of price level.
  - Locked/blacklisted phones (iCloud/activation lock, MDM, FRP, blacklisted IMEI) are effectively unusable: hidden by default, with a Settings toggle "Show locked/blacklisted".

## 8. Scraping plan
- Polite crawler: identify with a normal UA, 1 request per 2–5 s per worker, retry with backoff, stop on 429/403, no use of disallowed query params. Respect robots.txt.
- **Backfill** (initial + weekly): crawl all phone ads by slicing brand → model (and district if needed). Approx. 2,100 list pages at 25/page. Save list items; fetch ad pages lazily.
- **Fresh poll** (default every 5 min; the owner can change the interval in Settings, see 10b): fetch the first 1–3 pages of `/en/ads/sri-lanka/mobile-phones` (plus per-brand pages for Apple/Samsung/Xiaomi/etc. for redundancy), skip pinned/top ads already seen, upsert new listings, score, and notify.
- Dedupe by ad id/slug. Mark listings missing for N polls as removed/sold. Track price changes.
- Ad pages expire (roughly 2 months after posting; page meta has an unavailable_after date), so refresh stats continuously.
- Prefer embedded JSON (`window.initialData`) if present; otherwise HTML parsing with fixtures + parser tests so layout changes are caught (unit tests with saved HTML snapshots).
- Health: log scrape runs (pages, new ads, errors), alert the owner by push/email if the scraper fails or parsing returns zero ads.
- Fallback if blocked from Supabase IPs: GitHub Actions cron or a small VPS (Sri Lanka-friendly region), or a residential/datacenter proxy only if still compliant.
- Optional: use an Apify ikman actor only as a one-time comparison/sanity test.

## 9. Push notifications
- Flow: poll → new listing → score → if deal and matches any device prefs and not already sent → fetch ad page, run defect/replica checks → send via Expo Push API (batch) → record in `notifications_sent`.
- Expected latency: poll interval (5 min, tune after testing minimum interval of the scheduler **UNVERIFIED**) + seconds to a couple of minutes delivery. No instant option exists (no ikman API/webhooks).
- Runs in the cloud, so the app does **not** need to be open. Android delivers via FCM in background.
- Caveats: aggressive battery optimisation on Xiaomi/Oppo/Vivo/Samsung can delay or block notifications; user must disable battery optimisation for the app. Force-stopped apps may not receive pushes until reopened.
- Notification content: model, storage, condition, price, % below median, location; tap opens the in-app detail screen.
- All notification options (minimum deal tier to notify, watchlist, max price, quiet hours, include suspicious/damaged, etc.) live in the Settings menu (10b).
- Needs one-time Firebase project (FCM) and Expo credentials.

## 10. App (Expo / React Native) — screens
- **Deals feed** (home): nicer-than-ikman cards: photo, title, price, "−23% vs market" badge, median price, location, posted-ago, condition chip, member chip. Pull to refresh, infinite scroll, sort (best deal / newest / price).
- **Filters**: category (Phones now; extensible), brand, model, storage, condition, price range, % below market, location/district, include/hide suspicious and damaged. Saved filters.
- **Detail screen**: gallery (see photo policy), title, price, deal badge and explanation, specs table (brand, model, storage, RAM, condition...), description, posted time, views, seller type, price history chart, market comparison (median/p25/p75 with sample size), warnings (replica/defect/suspicious), safety tips, and prominent **"Open original ad on ikman"** button (deep link to the ad URL; falls back to browser). Share button.
- **Damaged tab**: defective ads only, segmented into Slightly low / Low / Very low (vs clean median), with defect-reason chips and severity; locked phones hidden by default.
- **Suspicious list** (reachable from Deals or Settings): ads priced beyond the suspicious cutoff, with warnings.
- **Alerts screen**: manage watchlist and notification preferences.
- **Settings screen**: all changeable values (see 10b).
- Navigation: bottom tabs **Deals · Damaged · Alerts · Settings**.
- **Product insights** (later): price trend per model.
- Design: modern, clean, dark/light mode, strong typography, skeleton loaders, offline cache of last feed.

## 10b. Settings menu spec (all changeable values)
A clean, grouped Settings screen (sections with sliders, steppers, segmented controls, toggles). Changes save instantly to `app_settings` in Supabase and are applied server-side on the next scraper run.
1. **Deal levels:** editable named tiers (default Deal 10%, Great 20%, AAA 30%); add/rename/remove; slider 5–60%. Live preview line, e.g. "iPhone 13 128GB used: median Rs X → AAA means below Rs Y". Suspicious cutoff slider (default 45%).
2. **Damaged levels:** cutoffs for Slightly low / Low / Very low (defaults 10–30 / 30–50 / 50%+). Toggles: show Damaged tab, show locked/blacklisted (default off).
3. **Scanning:** poll interval picker (presets 1 / 2 / 5 / 10 / 15 / 30 / 60 min + custom; limited by the scheduler's minimum **UNVERIFIED**; warn that very short intervals raise ikman rate-limit/block risk); pause scanning; scan scope (brands/categories); "Scan now" button; last-run status and scraper health.
4. **Notifications:** master toggle; minimum tier to notify (e.g. only AAA); brand/model watchlist; max price; quiet hours; include Suspicious / Damaged; notify on price drops; sound/vibration; "Send test notification"; battery-optimisation help.
5. **Feed defaults:** default sort, default category (Phones), default filters, hide ads older than N days, show/hide member (dealer) ads.
6. **AI analysis:** LLM description analysis on/off; daily spend cap.
7. **Appearance:** theme (system/light/dark), density, accent colour.
8. **Data:** recompute market stats now, clear cache, export CSV, app/scraper version.
**How the poll interval works:** the scheduler (pg_cron or equivalent) ticks at the smallest practical interval; the function exits immediately unless `now - last_poll_at >= poll_interval_minutes`. That way the owner changes the interval from the app without redeploying cron.

## 10c. UI/UX standards (hard requirement: very clean, modern, nicer than ikman)
- **Design system first:** tokens for colour, type scale, spacing, radius, elevation; light + dark; one accent colour; a small reusable component library (Card, Chip, Badge, Button, Segmented control, Bottom sheet, Skeleton, EmptyState, Toast).
- **Tooling:** Expo Router, React Native Reanimated for smooth motion, a fast list (FlashList) for large feeds, expo-image for photos, bottom sheets for filters, light haptics.
- **Look:** one clean font, generous spacing, price as the visual hero, clear hierarchy, minimal clutter. Distinct colour systems for deal tiers (Deal/Great/AAA), damaged levels, and suspicious warnings.
- **Quality bar:** 60fps scrolling, skeleton loaders, pull-to-refresh, designed empty/error/offline states, 48dp touch targets, good contrast, font scaling, consistent copy.
- **Process:** before building every screen, use the frontend-design / design-system guidance, and show the owner a visual preview of the Deals feed, Damaged tab, Detail and Settings screens for approval (they can review on the phone) before wiring data.

## 11. Legal / policy decisions (recommendations)
- **Release scope: personal use only for now (owner's decision).** Revisit before any sharing or public release.
- Not legal advice. Ikman's terms forbid copying/republishing/storing material without written permission; robots.txt restricts query-param URLs; no public API.
- **Personal-use build:** store all structured data and descriptions in a private DB for the owner's use; link back to ikman for every ad. Low practical risk.
- **Phone numbers / seller names:** do NOT scrape-store or display. They're personal data and gated by ikman. The "Open original ad on ikman" button leads to ikman's own Call/WhatsApp/Chat buttons. (Owner asked "if can": the answer is technically possible but not recommended.) **Update 3 Oct 2026:** the owner chose a live lookup: the `seller-contact` Edge Function reads the number from the ikman ad when a signed-in user taps "Show seller's number" and returns it without storing or logging it (30 lookups per user per hour; only lookup times are kept, for a day).
- **Photos:** watermarked by ikman; hotlink from ikman's image host rather than re-hosting; for any public release show a thumbnail only or none.
- **Public release:** first email support@ikman.lk for permission/data partnership (pitch: sends them buyers). If refused or no answer, ship a "deal card" version: title, price, badge, link — no description clone, no photos.
- Scrape politely, no bypassing of protections, keep request volume low, and keep the data private (Supabase RLS, no public API keys exposed beyond anon-with-RLS).

## 12. Accounts / one-time setup (do on a laptop BEFORE the 2 laptop-free days, ~30–45 min)
1. GitHub repo for the project.
2. Supabase project (free tier ok initially); note project URL + keys; enable pg_cron and Edge Functions.
3. Expo account; install EAS CLI; create the Expo project; run **one EAS build** to confirm an installable APK.
4. Firebase project for FCM; add `google-services.json`; configure Expo push credentials.
5. (Optional) Apify account + token for a comparison test only.
6. (Optional) Anthropic API key for the LLM defect-classification step; store as a Supabase secret.
7. **Run the proof-of-concept scraper once from a machine/network that can reach ikman** to answer: does pagination go deep, does JSON-in-page exist, any blocking? (Claude's own sandbox blocks outside sites and cannot test this.)
8. Add secrets to Supabase/GitHub (never in the app bundle).
Also on the phone: allow "install unknown apps" to sideload the APK; disable battery optimisation for the app.

## 12b. What Claude Code needs (environment, permissions, sandbox) — owner action list
**A. Network access / sandbox (most important).** The sandbox that blocks outside sites is why the scraper can't be tested from the chat session. Claude cannot switch its own sandbox off; the owner must change the settings of the environment Claude Code runs in. Allow outbound access (or full network access) to these domains: `ikman.lk`, `i.ikman-st.com` (images), `*.supabase.co` and `api.supabase.com`, `exp.host` (Expo push API), `expo.dev` / `api.expo.dev` (EAS), `registry.npmjs.org`, `github.com` / `api.github.com`, `api.anthropic.com` (LLM step), `fcm.googleapis.com` and `console.firebase.google.com` (Firebase), `pypi.org` if Python is used, `apify.com` (optional). Exact setting names vary between Claude Code surfaces; check the environment's network settings rather than guessing a menu path. If running Claude Code locally, allow the sandbox network and Bash permissions for node/npm, `eas`, the Supabase CLI and `curl` to ikman.
**B. Permissions.** Use a permission mode that allows file edits and the commands above without a prompt every time, but keep destructive commands (deleting files, dropping database tables, force-pushes) behind approval.
**C. Accounts and keys (owner only: sign-up, 2FA, payments):** GitHub; Supabase; Expo; Firebase (for FCM); Anthropic API key (LLM defect analysis); optional Apify for a one-off comparison.
**D. Connections:** connect the GitHub repo to Claude Code; connect the Supabase connector in the Claude app so Claude can create tables, functions and cron jobs from chat; give Claude an Expo access token (`EXPO_TOKEN`) so it can trigger EAS builds, and a Supabase access token if deploying functions from the CLI.
**E. Secrets:** store keys as Supabase secrets, GitHub secrets and EAS secrets; never in the repo or app bundle; `.env` gitignored; the Supabase service-role key only on the server side (the app uses the anon key + RLS).
**F. Android phone:** allow "install unknown apps" for sideloading the APK; accept the Play Protect prompt; allow notifications; disable battery optimisation/auto-start restrictions for the app. The EAS `preview` build profile with `android.buildType: apk` produces an installable APK.
**G. What Claude Code does itself:** scaffold the repo; write and test the scraper against saved HTML fixtures; migrations/schema; Edge Functions and cron; alias table and defect rules; LLM step; the Expo app and design system; `eas.json`; GitHub Actions; trigger EAS builds; commit and push; iterate on feedback.
**H. Owner confirmations along the way:** spend approvals (Supabase paid features, API usage), EAS build quota limits on the free plan **UNVERIFIED**, and any permission prompts.
**I. Budget expectation:** expected to be low (Supabase free tier, Expo free builds, small LLM cost with a daily cap, no Apify), but **UNVERIFIED**; verify current limits when setting up.

## 13. Milestones
- **M0 – Spike (laptop, first):** fetch/parse 20–50 list pages and ~50 ad pages; save HTML fixtures; confirm structured JSON/fields; test pagination depth; test from Supabase/GitHub Actions IPs.
- **M1 – Backfill + schema:** tables, normalisation, alias table, product keys, backfill crawl by brand/model.
- **M2 – Pricing engine:** clean-set median/percentiles, thresholds, defect/replica rules, tests, review CSV of top deals for manual sanity check.
- **M3 – Scheduler + fresh poll:** 5-min polling, dedupe, removed/sold tracking, health logs.
- **M4 – App MVP:** design system + approved visual previews, then Expo app: deals feed, Damaged tab (Slightly low / Low / Very low), filters, detail screen, "Open on ikman", Settings screen (10b), first APK via EAS.
- **M5 – Push alerts:** device registration, notification settings (min tier, watchlist, quiet hours), notify pipeline, user-changeable poll interval, battery-optimisation guidance.
- **M6 – LLM defect pass + polish:** Sinhala/Singlish handling, UI polish, price history charts, OTA updates.
- **M7 – Extend:** more categories (laptops), analytics, optional ikman partnership conversation.

## 14. Decisions (answered by the owner)
- **Damaged items:** shown in a separate Damaged tab, categorised Slightly low / Low / Very low (see section 7).
- **LLM:** yes, use an LLM pass on messy / Sinhala / Singlish descriptions (candidates only, with a daily spend cap).
- **Deal thresholds:** user-selectable in Settings with named tiers (e.g. Deal / Great / AAA); defaults in section 6.
- **Release scope:** personal use only for now.
- **Poll interval:** user-changeable in Settings (default 5 min).
- **Settings:** every changeable value lives in a proper Settings menu (10b).
- **UI:** very clean, modern, polished UI is a hard requirement (10c).
- **Still to confirm (minor):** whether "very low / low / slightly low" means price level (assumed) or defect severity.

## 15. Risks / unknowns summary
- Ikman terms/takedown risk (esp. public release); site layout changes breaking parsers; IP blocking/rate limits; pagination depth cap; scheduler minimum interval and Edge Function time limits; asking price ≠ real price; fake/scam listings that look like deals; Android battery optimisation affecting notification delivery; thin data for rare models (no deal shown when sample is small).

## 16. Sources
- Ikman phone listing: https://ikman.lk/en/ads/sri-lanka/mobile-phones
- Example ad page: https://ikman.lk/en/ad/apple-iphone-13-pro-256gb-5g-used-for-sale-gampaha
- Ikman terms: https://ikman.lk/en/terms
- Ikman robots.txt: https://ikman.lk/robots.txt
- Ikman llms.txt: https://ikman.lk/llms.txt
- Ikman Saved Search: https://blog.ikman.lk/en/introducing-saved-search-on-ikman/
- Apify actor (logiover): https://apify.com/logiover/ikman-lk-scraper
- Apify actor (fmntec): https://apify.com/fmntec/my-actor-3
- Community scraper using embedded JSON: https://github.com/randikabanura/ikman-scraper
