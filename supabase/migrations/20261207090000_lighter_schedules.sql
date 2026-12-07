-- Lighter background load (the database stopped answering for minutes at a time on 6-7 Dec:
-- sign-in timed out with 504s while scoring and pricing runs piled up on the small compute).
--
--   1. Deal scoring runs every 10 minutes on its own schedule instead of every 2 minutes in front
--      of the alerts. Alerts (notify_deals) still check every 2 minutes. New ads and price changes
--      don't wait for the 10 minutes: the crawler scores them right after each ikman check
--      (crawl -> refresh_pricing -> score_listings), and a price change queues the ad for scoring
--      (listings_mark_unscored), so price-drop alerts stay as quick as before.
--   2. Scoring runs never pile up. A run that finds another one going waits for it up to 30 s,
--      then skips; its ads stay queued (scored_at is null) for the next run. Before, every caller
--      waited on the lock for as long as it took, each holding a database connection.
--   3. Market prices are recomputed every 30 minutes instead of 10, and the crawler's call after
--      each ikman check only recomputes them if the last recompute is over 30 minutes old (was 5).
--      Two recomputes never run at once: the second one just scores.
--
-- Both functions are patched in place from their live definitions (as 20261004100000_gpu_deal_tiers
-- does), so nothing else in them changes. The migration stops if the text to replace isn't found.

set lock_timeout = '5s';

-- 2. score_listings: wait up to 30 s for a run in progress, then skip
do $do$
declare d text; n text;
begin
  d := pg_get_functiondef('public.score_listings()'::regprocedure);
  n := replace(d, 'v_changed int;', 'v_changed int; v_waited int := 0;');
  n := replace(n, 'select * into st from score_state where id = 1 for update;', $r$select * into st from score_state where id = 1 for update skip locked;
  -- a run already going: wait for it up to 30 s, then skip (its ads stay queued for the next run)
  while not found and v_waited < 30 loop
    perform pg_sleep(1);
    v_waited := v_waited + 1;
    select * into st from score_state where id = 1 for update skip locked;
  end loop;
  if not found then
    return jsonb_build_object('skipped', 'another scoring run is still going');
  end if;$r$);
  if n = d or position('skip locked' in n) = 0 or position('v_waited int := 0;' in n) = 0 then
    raise exception 'score_listings: live definition differs from what this migration expects';
  end if;
  execute n;
end $do$;

-- 3. refresh_pricing: recompute at most every 30 minutes, never two at once
do $do$
declare d text; n text;
begin
  d := pg_get_functiondef('public.refresh_pricing()'::regprocedure);
  n := replace(d,
    $o$if exists (select 1 from scrape_runs where kind = 'stats' and status = 'done' and finished_at > now() - interval '5 minutes') then$o$,
    $r$if exists (select 1 from scrape_runs where kind = 'stats' and status = 'done' and finished_at > now() - interval '30 minutes')
     or not pg_try_advisory_xact_lock(hashtext('public.recompute_price_stats')) then$r$);
  if n = d then
    raise exception 'refresh_pricing: live definition differs from what this migration expects';
  end if;
  execute n;
end $do$;

-- 1 and 3: schedules
select cron.alter_job((select jobid from cron.job where jobname = 'notify-deals'),
  command := $$ select public.notify_deals(); $$);

select cron.schedule('score-listings', '5-59/10 * * * *', $$ select public.score_listings(); $$);

select cron.alter_job((select jobid from cron.job where jobname = 'refresh-pricing'),
  schedule := '*/30 * * * *');
