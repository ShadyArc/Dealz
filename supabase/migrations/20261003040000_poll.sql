-- M3: fresh poll, sold/removed tracking, health, slimming of old ads.
-- One pg_cron tick a minute picks the crawl mode: poll when due (app_settings.poll_interval_minutes),
-- otherwise continue the backfill, otherwise fetch ad pages every 2nd minute.

-- Poll is due when scanning isn't paused and the interval has passed (20 s slack for cron jitter).
create function public.poll_due() returns boolean
language sql stable set search_path = public as $$
  select not scanning_paused
     and (last_poll_at is null
          or now() - last_poll_at >= make_interval(mins => poll_interval_minutes) - interval '20 seconds')
  from app_settings where id = 1;
$$;

-- Called by the crawl function once it holds the lock.
create function public.poll_begin() returns bigint
language sql set search_path = public as $$
  update app_settings set last_poll_at = now() where id = 1;
  insert into scrape_runs (kind, status) values ('poll', 'running') returning id;
$$;

create function public.run_finish(p_run_id bigint, p_errors int, p_note text) returns void
language sql set search_path = public as $$
  update scrape_runs set status = case when p_errors > 0 and pages = 0 then 'failed' else 'done' end,
         finished_at = now(), errors = errors + p_errors, note = coalesce(p_note, note)
  where id = p_run_id;
$$;

-- Ad pages to fetch, most urgent first:
--   0 new ads from the poll (alerts need their description), 1 re-checks of ads in a feed,
--   2 never fetched (backlog, newest first), 3 other re-checks
create or replace function public.details_next(p_limit int) returns table (id text, slug text)
language sql set search_path = public as $$
  select l.id, l.slug from listings l
  where l.status = 'active' and (l.detail_fetched_at is null or l.recheck_requested)
  order by case
             when l.detail_fetched_at is null and l.first_seen_at > now() - interval '1 hour' then 0
             when l.recheck_requested and l.feed in ('deals', 'suspicious', 'damaged') then 1
             when l.detail_fetched_at is null then 2
             else 3
           end,
           l.first_seen_at desc, l.id
  limit p_limit;
$$;

-- Hourly: expire, queue re-checks of ads in a feed, slim long-removed ads.
-- Result is kept in cron.job_run_details (return message).
create function public.maintain_listings() returns jsonb
language plpgsql set search_path = public as $$
declare v_expired int; v_recheck int; v_slimmed int;
begin
  -- ikman ads expire ~60 days after posting (deactivates_at from the ad page)
  update listings set status = 'removed', feed = null, tier = null
  where status = 'active' and deactivates_at < now();
  get diagnostics v_expired = row_count;

  -- sold ads vanish from ikman without notice: re-check every ad in a feed once a day
  update listings set recheck_requested = true
  where status = 'active' and not recheck_requested and feed in ('deals', 'suspicious', 'damaged')
    and last_seen_at < now() - interval '24 hours';
  get diagnostics v_recheck = row_count;

  -- removed for 30+ days: keep identity, price and dates (price history, trends), drop the bulk
  update listings set description = null, attrs = null, image_ids = '{}', details = null
  where status = 'removed' and last_seen_at < now() - interval '30 days'
    and (description is not null or attrs is not null or cardinality(image_ids) > 0);
  get diagnostics v_slimmed = row_count;

  return jsonb_build_object('expired', v_expired, 'recheck', v_recheck, 'slimmed', v_slimmed);
end $$;

do $$
declare f text;
begin
  foreach f in array array['poll_due()', 'poll_begin()', 'run_finish(bigint, int, text)', 'maintain_listings()']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- Scraper health at a glance (also for the app's Settings > Scanning section).
create view public.scraper_health with (security_invoker = true) as
select
  (select max(started_at) from scrape_runs where kind = 'poll' and status = 'done') as last_poll_ok_at,
  (select count(*) from scrape_runs where kind = 'poll' and started_at > now() - interval '24 hours') as polls_24h,
  (select count(*) from scrape_runs where kind = 'poll' and status = 'failed' and started_at > now() - interval '24 hours') as failed_polls_24h,
  (select coalesce(sum(ads_new), 0) from scrape_runs where kind = 'poll' and started_at > now() - interval '24 hours') as new_ads_24h,
  (select count(*) from listings where first_seen_at > now() - interval '24 hours') as first_seen_24h,
  (select count(*) from listings where status = 'active') as active_ads,
  (select count(*) from listings where status = 'active' and feed = 'deals') as deals,
  (select count(*) from listings where status = 'active' and (detail_fetched_at is null or recheck_requested)) as ad_pages_queued,
  (select status from scrape_runs where kind = 'backfill' order by id desc limit 1) as backfill_status,
  (select paused_until from crawl_lock where name = 'ikman') as paused_until,
  (select note from crawl_lock where name = 'ikman') as pause_reason,
  (select scanning_paused from app_settings where id = 1) as scanning_paused,
  (select poll_interval_minutes from app_settings where id = 1) as poll_interval_minutes,
  pg_database_size(current_database()) as db_bytes;

-- ---------- scheduling ----------
-- same name: replaces the M1 job
select cron.schedule('crawl-tick', '* * * * *', $$
  select case
    when (select scanning_paused from public.app_settings where id = 1) then null
    when public.poll_due() then public.crawl_invoke('poll')
    when exists (select 1 from public.scrape_runs where kind = 'backfill' and status = 'running')
      then public.crawl_invoke('backfill')
    when extract(minute from now())::int % 2 = 0
      and exists (select 1 from public.listings where status = 'active' and (detail_fetched_at is null or recheck_requested))
      then public.crawl_invoke('details')
  end;
$$);

select cron.schedule('maintain-listings', '17 * * * *', $$ select public.maintain_listings(); $$);
