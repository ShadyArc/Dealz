-- Cheaper background jobs (8 Dec). The small compute's CPU allowance ran out every evening (~21:30
-- UTC) and the app went down until after midnight. Measured on the live database by the work each
-- job does (pg_stat_statements block reads since October): the deal alerts were ~70% of all database
-- work, deal scoring and the market-price refresh most of the rest.
--
--   1. Deal alerts (notify_deals), ~209,000 blocks a run:
--      - the shop-repost check (one alert per shop + phone + price) ran for every recent ad x phone,
--        before it was known which of them would alert, and each time it read every ad of that model
--        (~1,500 rows): ~95% of the job's work. The per-phone rows are now worked out first
--        (materialized), so the checks run only for the few rows that would alert. Same alerts.
--      - it looks back 6 hours (the window instant / 15-minute / hourly alerts use) instead of 26, and
--        26 only while a phone has the daily roundup. Same alerts: per phone, nothing older than its
--        own window could alert anyway.
--      - an index on price_history (seen_at) for "price changes in the window" (it read the whole
--        price history each run).
--   2. Deal scoring (score_listings): unscored ads have their own small index; each run read all
--      ~36,000 active ads to find the 0-3 new ones. A full rescore (settings changed) still reads them
--      all.
--   3. Market prices (recompute_price_stats): price_stats.changed_at moves only when the median
--      changes or a product gets / loses its market price, the only things scoring uses. Any change
--      (one more ad, a new 25th percentile) queued every ad of that model for rescoring (~7,000 ads
--      after each recompute).
--   4. Hourly clean-up (maintain_listings): expiry and the 30-day "gone" check use a small index on
--      deactivates_at instead of reading every active ad twice. Clearing the text of ads removed 30+
--      days ago (a read of the whole table) moved to the daily purge.
--   5. Nightly purge (purge_old_data) failed every night: a statement timeout on a full read of the
--      ads table for ads removed 180+ days ago (none exist yet), so the cron run log was never trimmed
--      (137,000 rows). The ads delete now goes through the first_seen_at index (an ad last seen 180
--      days ago was first seen at least that long ago), the run log is trimmed at most 50,000 rows a
--      night, and the job gets 5 minutes instead of 2.
--   6. Crawler tick: it started the ad-page fetcher every 2 minutes because of 374 old ads the fetcher
--      never takes (no ad page and first seen over 2 days ago): ~500 empty runs a day. It now uses
--      the fetcher's own rule (details_next).
--   7. Shop AI matching every 30 minutes, 10 minutes after the shop readers (was every 10 minutes;
--      none of its runs in the last 36 hours found anything to do).
--
-- Functions are patched in place from their live definitions (as 20261207090000_lighter_schedules
-- does), so nothing else in them changes. The migration stops if a text to replace isn't found
-- exactly once.

set lock_timeout = '5s';

create function pg_temp.replace_once(p_src text, p_old text, p_new text, p_what text) returns text
language plpgsql as $$
begin
  if p_old = '' or (length(p_src) - length(replace(p_src, p_old, ''))) / length(p_old) <> 1 then
    raise exception '%: live definition differs from what this migration expects (%)', p_what, left(p_old, 60);
  end if;
  return replace(p_src, p_old, p_new);
end $$;

-- 1. notify_deals
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.notify_deals()'::regprocedure);
  d := pg_temp.replace_once(d, 'v_rows jsonb;', 'v_rows jsonb;
  v_window interval;', 'notify_deals');
  d := pg_temp.replace_once(d, 'select * into s from app_settings where id = 1;',
$r$select * into s from app_settings where id = 1;
  -- how far back any phone can still be alerted: 6 h (instant, 15 min, hourly), 26 h for a daily roundup
  select case when bool_or(coalesce(coalesce(up.notification_prefs, s.notification_prefs) ->> 'timing', 'instant') = 'daily')
              then interval '26 hours' else interval '6 hours' end
  into v_window
  from devices dv left join user_prefs up on up.user_id = dv.user_id
  where dv.disabled_at is null;$r$, 'notify_deals');
  d := pg_temp.replace_once(d,
$o$    -- 26 h covers the daily roundup; each phone narrows it to its own window below
    select id from listings where first_seen_at > now() - interval '26 hours'
    union
    select listing_id from price_history where seen_at > now() - interval '26 hours'$o$,
$r$    -- v_window covers every phone; each phone narrows it to its own window below
    select id from listings where first_seen_at > now() - v_window
    union
    select listing_id from price_history where seen_at > now() - v_window$r$, 'notify_deals');
  d := pg_temp.replace_once(d,
    $o$and (l.first_seen_at > now() - interval '26 hours' or h.changed_at > now() - interval '26 hours')$o$,
    $r$and (l.first_seen_at > now() - v_window or h.changed_at > now() - v_window)$r$, 'notify_deals');
  d := pg_temp.replace_once(d, '), per_device as (',
$r$), per_device as materialized (
    -- worked out first, so the duplicate checks below run only for the rows that would alert (the
    -- shop-repost check reads every ad of the model; run for every ad x phone it was ~95% of the work)$r$,
    'notify_deals');
  execute d;
end $do$;

-- 2. score_listings
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.score_listings()'::regprocedure);
  d := pg_temp.replace_once(d,
    $o$select l.id from listings l where l.status = 'active' and (v_full or l.scored_at is null)$o$,
$r$-- the queue (listings_unscored_idx), or every active ad after a settings change
    select l.id from listings l where l.status = 'active' and l.scored_at is null
    union
    select l.id from listings l where v_full and l.status = 'active'$r$, 'score_listings');
  execute d;
end $do$;

-- 3. recompute_price_stats
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.recompute_price_stats()'::regprocedure);
  d := pg_temp.replace_once(d,
    'computed_at = excluded.computed_at, changed_at = excluded.changed_at, sample_size = excluded.sample_size,',
$r$computed_at = excluded.computed_at, sample_size = excluded.sample_size,
      -- scoring uses only the median and whether there is one: only those queue the model's ads again
      changed_at = case when price_stats.median is distinct from excluded.median
                          or (price_stats.sample_size > 0) is distinct from (excluded.sample_size > 0)
                        then excluded.changed_at else price_stats.changed_at end,$r$,
    'recompute_price_stats');
  execute d;
end $do$;

-- 4. maintain_listings (hourly)
create or replace function public.maintain_listings() returns jsonb
language plpgsql set search_path to 'public' as $$
declare v_expired int; v_gone int; v_recheck int;
begin
  -- ikman ads expire ~60 days after posting (deactivates_at from the ad page; listings_deactivates_idx)
  update listings set status = 'removed', feed = null, tier = null
  where status = 'active' and deactivates_at < now();
  get diagnostics v_expired = row_count;

  -- no weekly full crawl any more: an old ad never read (no expiry date) and not shown on any list
  -- page for 30 days is gone
  update listings set status = 'removed', feed = null, tier = null
  where status = 'active' and deactivates_at is null and last_seen_at < now() - interval '30 days';
  get diagnostics v_gone = row_count;

  -- sold ads vanish from ikman without notice: re-check every ad in a feed once a day
  update listings set recheck_requested = true
  where status = 'active' and not recheck_requested and feed in ('deals', 'suspicious', 'damaged')
    and last_seen_at < now() - interval '24 hours';
  get diagnostics v_recheck = row_count;

  -- clearing the text of ads removed 30+ days ago: purge_old_data, once a day
  return jsonb_build_object('expired', v_expired, 'gone', v_gone, 'recheck', v_recheck);
end $$;

-- 5. purge_old_data (daily, 21:53 UTC = 03:23 Sri Lanka time)
create or replace function public.purge_old_data() returns jsonb
language plpgsql security definer set search_path = public, cron as $$
declare v_ads int; v_slimmed int; v_runs int; v_cron int;
begin
  -- removed ads 180+ days after they were last seen (price_history / notifications cascade); an ad last
  -- seen that long ago was first seen at least that long ago, so listings_first_seen_idx finds them
  delete from listings where status = 'removed' and last_seen_at < now() - interval '180 days'
    and first_seen_at < now() - interval '180 days';
  get diagnostics v_ads = row_count;

  -- removed for 30+ days: keep identity, price and dates (price history, trends), clear the bulky fields
  update listings set description = null, attrs = null, image_ids = '{}', details = null
  where status = 'removed' and last_seen_at < now() - interval '30 days'
    and (description is not null or attrs is not null or cardinality(image_ids) > 0);
  get diagnostics v_slimmed = row_count;

  delete from scrape_runs r where r.started_at < now() - interval '30 days'
    and not exists (select 1 from backfill_slices s where s.run_id = r.id and s.status = 'pending');
  get diagnostics v_runs = row_count;

  -- pg_cron run log older than 7 days, at most 50,000 rows a night (the first nights catch up)
  delete from cron.job_run_details where runid in (
    select runid from cron.job_run_details where end_time < now() - interval '7 days'
    order by runid limit 50000);
  get diagnostics v_cron = row_count;

  return jsonb_build_object('ads', v_ads, 'slimmed', v_slimmed, 'runs', v_runs, 'cron_log', v_cron);
end $$;

select cron.alter_job((select jobid from cron.job where jobname = 'purge-old-data'),
  command := $$ set statement_timeout = '5min'; select public.purge_old_data(); $$);

-- 6. crawl-tick: start the ad-page fetcher only when details_next has something for it
do $do$
declare c text;
begin
  select command into c from cron.job where jobname = 'crawl-tick';
  c := pg_temp.replace_once(c,
    $o$and exists (select 1 from public.listings where status = 'active' and (detail_fetched_at is null or recheck_requested))$o$,
$r$and exists (select 1 from public.listings where status = 'active'  -- details_next's rule
                  and ((detail_fetched_at is null and first_seen_at > now() - interval '2 days') or recheck_requested))$r$,
    'crawl-tick');
  perform cron.alter_job((select jobid from cron.job where jobname = 'crawl-tick'), command := c);
end $do$;

-- 7. shop AI matching: 10 minutes after each shop read (shop-prices runs at :03 and :33)
select cron.alter_job((select jobid from cron.job where jobname = 'shop-match'), schedule := '13,43 * * * *');

-- Indexes. On the live database they were built first with CREATE INDEX CONCURRENTLY (a plain build
-- blocks the crawler's writes to the ads table), so this only builds them on a fresh database.
do $do$
begin
  if to_regclass('public.price_history_seen_idx') is null then
    create index price_history_seen_idx on public.price_history (seen_at);
  end if;
  if to_regclass('public.listings_unscored_idx') is null then
    create index listings_unscored_idx on public.listings (id) where status = 'active' and scored_at is null;
  end if;
  if to_regclass('public.listings_deactivates_idx') is null then
    create index listings_deactivates_idx on public.listings (deactivates_at) where status = 'active';
  end if;
end $do$;
