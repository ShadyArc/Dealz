# Owner setup checklist

Claude already did everything that didn't need your accounts. The rest needs you to sign in. **Step 1 is the only one left before you leave** (step 0 is done). Step 4 is easiest on a laptop. Steps 5–6 can wait.

## Already done by Claude (no action needed)
- [x] M0 spike: ikman is reachable from the Claude cloud session and from Supabase. See `docs/m0-spike-findings.md`.
- [x] Supabase project **ikman-deals** created (org ArkDevs, region ap-south-1 Mumbai, free plan): `https://erhrfqcbgjjepxiuupdj.supabase.co`
- [x] Database schema applied (listings, products, price_stats, price_history, devices, notifications_sent, app_settings, scrape_runs, …) with RLS; pg_cron and pg_net enabled.
- [x] Scraper code, taxonomy, defect rules, pricing engine, and 26 passing tests.
- [x] Expo app skeleton (`app/`), `eas.json` with an APK `preview` profile. APKs are built in the cloud with EAS, triggered from the Claude session.
- [x] Claude's network access: nothing to change. ikman, Supabase, npm and GitHub all work from this environment.

## 0. Make the GitHub repo private ✅ done
Keep ShadyArc/Dealz private: test fixtures include real ad descriptions and shop names, and Firebase config will live here.

## GitHub Actions: not needed
GitHub Actions is blocked on this account ("invalid payment method – authorization hold failed"). **You don't need to add a card.** Everything runs without it:
- APK builds: Claude runs `eas build` directly from the Claude cloud session, which can reach expo.dev.
- Backfill and 5-minute polling: Supabase Edge Functions plus pg_cron, crawling in small chunks per run.
- Tests: Claude runs them before every push.
The workflows in `.github/workflows/` are now manual-only, so they no longer send failure emails, and they'll work if Actions is ever enabled.

## 1. Expo token → Claude environment variable (≈5 min, works on a phone)
1. Sign up or log in at https://expo.dev.
2. Avatar → **Account settings → Access tokens → Create token** (name it `claude`). Copy it.
3. In the Claude app, open this session's **cloud environment menu (title bar) → Edit**. Add an environment variable named **`EXPO_TOKEN`** with the token as its value. Don't paste the token into the chat.
4. Start a new session (environment variables are picked up at session start) and ask Claude to "run the first EAS build". Claude links the EAS project, starts the build and gives you the install link.

## 1b. Storage cleanup: paste one SQL snippet ✅ done
Claude's database tool can't run anything that deletes rows (the approval prompt cancels itself), so this one step is yours:
1. Supabase dashboard → your project → **SQL Editor** → **New query**.
2. Paste the whole of [`supabase/manual/purge_old_data.sql`](../supabase/manual/purge_old_data.sql) and tap **Run**.
It schedules a daily cleanup: sold/expired ads are deleted 180 days after they disappear, and old run logs after 30 / 7 days. Without it everything still works; the database just grows by roughly 150 MB a year.

## 2. Install the APK (when the build finishes, ≈15 min)
Open the build link on your phone and install. Allow **Install unknown apps** for your browser, and accept the Play Protect prompt.

## 3. Supabase keys: nothing to do
Edge Functions get the service key automatically, and Claude manages the database through the Supabase connector. Never put the service/secret key in the app or the repo.

## 4. Firebase for push notifications (≈10 min, easier on a laptop)
The server side is already live; only Firebase is missing. Then Claude builds app 1.2.0.
1. https://console.firebase.google.com → **Create a project** (e.g. `dealz`; Google Analytics off is fine).
2. In the project: **Add app → Android**, package name **`com.shadyarc.dealz`** (must match exactly), skip the other steps. Download **`google-services.json`** and paste its contents to Claude in chat. It isn't secret-grade; Claude stores it as an EAS file variable (`GOOGLE_SERVICES_JSON`), not in git.
3. Firebase → ⚙ **Project settings → Service accounts → Generate new private key** (downloads a JSON). This one IS secret: don't paste it into chat or the repo.
4. https://expo.dev → project **dealz** → **Credentials** → Android → **com.shadyarc.dealz** → **FCM V1 service account key → Add a service account key** → upload that JSON → Save.
5. Tell Claude "done": it builds the new APK; install it over the old app and allow notifications. Alerts tab → **Send a test alert**.

## 5. Gemini API key for the AI description check (M6, ≈3 min)
1. https://aistudio.google.com/apikey → **Create API key** (free tier is enough: ~20–200 requests a day, 10 ads each). Note: on the free tier Google may use prompts to improve its products; the prompts are public ad titles/descriptions only (no seller names or numbers).
2. Supabase dashboard → project → **Edge Functions → Secrets** → add `GEMINI_API_KEY` = the key. Don't paste it in chat or the repo.
3. Tell Claude: it runs a test batch, then switches the check on (`app_settings.llm_enabled`). Model: `app_settings.llm_model`; daily request cap: `llm_daily_cap`.

## 6. On the Android phone (when the real app with notifications ships)
- Allow notifications for Dealz.
- Settings → Apps → Dealz → Battery → **Unrestricted** (and allow auto-start on Xiaomi/Oppo/Vivo).

## Notes
- The free Supabase plan pauses projects after about a week with no activity. The 5-minute poller will keep it active once it runs.
- Your other Supabase project "Islam Book Business App" is paused and was not touched. The free plan allows 2 active projects.
- `ikman-probe` is a throwaway Edge Function used for the spike. It can be deleted any time.
