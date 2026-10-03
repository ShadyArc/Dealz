# Owner setup checklist

Claude already did everything that didn't need your accounts. The rest needs you to sign in. **Do steps 0–3 before you leave.** Step 4 is easiest on a laptop. Steps 5–6 can wait.

## Already done by Claude (no action needed)
- [x] M0 spike: ikman is reachable from the Claude cloud session and from Supabase. See `docs/m0-spike-findings.md`.
- [x] Supabase project **ikman-deals** created (org ArkDevs, region ap-south-1 Mumbai, free plan): `https://erhrfqcbgjjepxiuupdj.supabase.co`
- [x] Database schema applied (listings, products, price_stats, price_history, devices, notifications_sent, app_settings, scrape_runs, …) with RLS; pg_cron and pg_net enabled.
- [x] Scraper code, taxonomy, defect rules, pricing engine, and 26 passing tests. GitHub Actions runs them on every push.
- [x] Expo app skeleton (`app/`), `eas.json` with an APK `preview` profile, and an **"EAS build"** GitHub workflow, so APKs are built in the cloud from your phone.
- [x] Claude's network access: nothing to change. ikman, Supabase, npm and GitHub all work from this environment.

## 0. Make the GitHub repo private (1 min, recommended)
ShadyArc/Dealz is currently **public**. Plan §11 says to keep ikman data private, and Firebase config will live here. Go to GitHub → repo → **Settings → General → Danger zone → Change visibility → Private**. Test fixtures were already stripped of descriptions and shop names in case it stays public.

## 1. Expo token → GitHub secret (≈5 min, works on a phone)
1. Sign up or log in at https://expo.dev.
2. Avatar → **Account settings → Access tokens → Create token** (name it `github-actions`). Copy it.
3. GitHub → repo **ShadyArc/Dealz → Settings → Secrets and variables → Actions → New repository secret**. Name: `EXPO_TOKEN`, value: the token.

## 2. First APK build (≈15 min wait, works on a phone)
1. GitHub → **Actions → "EAS build" → Run workflow**, choosing the branch `claude/laptop-only-tasks-faojdg` (or `main` after merging) and profile `preview`.
2. On the first run it creates the EAS project and commits the project id to `app/app.json`.
3. The build itself runs on expo.dev. When it finishes, open the build page on your phone and install the APK.
4. On the phone: allow **Install unknown apps** for your browser, and accept the Play Protect prompt.

## 3. Supabase keys → GitHub secrets (≈3 min)
The backfill runs on GitHub Actions and writes to Supabase, so it needs the server key:
1. https://supabase.com/dashboard/project/erhrfqcbgjjepxiuupdj/settings/api-keys → copy the **secret / service_role** key. Never put it in the app.
2. Add GitHub secrets: `SUPABASE_URL` = `https://erhrfqcbgjjepxiuupdj.supabase.co` and `SUPABASE_SERVICE_ROLE_KEY` = that key.

## 4. Firebase for push notifications (≈15 min, easier on a laptop)
1. https://console.firebase.google.com → **Add project** (e.g. `dealz`; Analytics off is fine).
2. **Add app → Android**, package name **`com.shadyarc.dealz`** (must match exactly). Download `google-services.json`. You can paste its contents to Claude in chat; it is not secret-grade, but keep the repo private.
3. Firebase → Project settings → **Service accounts → Generate new private key** (a JSON file). This one IS secret: don't paste it into chat or the repo.
4. expo.dev → your project **dealz → Credentials → Android → com.shadyarc.dealz → FCM V1 service account key → Upload** that JSON.

## 5. Anthropic API key for the LLM defect pass (later, M6)
https://console.anthropic.com → API keys → create one, with a monthly spend limit. Add it as a Supabase Edge Function secret named `ANTHROPIC_API_KEY`: Dashboard → Edge Functions → Secrets.

## 6. On the Android phone (when the real app with notifications ships)
- Allow notifications for Dealz.
- Settings → Apps → Dealz → Battery → **Unrestricted** (and allow auto-start on Xiaomi/Oppo/Vivo).

## Notes
- The free Supabase plan pauses projects after about a week with no activity. The 5-minute poller will keep it active once it runs.
- Your other Supabase project "Islam Book Business App" is paused and was not touched. The free plan allows 2 active projects.
- `ikman-probe` is a throwaway Edge Function used for the spike. It can be deleted any time.
