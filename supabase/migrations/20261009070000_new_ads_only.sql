-- Spend the (free plan's) database and crawling budget on new ads. Old ads stay as they are: they
-- keep counting in market prices and showing in the feeds until they expire.
--   * No weekly full crawl (16,900 list pages a week to re-find every old ad).
--   * Ad pages: new ads (first seen in the last 2 days) and the daily re-check of ads in a feed (sold /
--     price changed), not the backlog of old ads never read (~32,000).
--   * AI check: new ads (posted in the last 3 days) and ads in a feed, newest first.
--   * Without the weekly crawl, old ads taken down by their sellers are no longer noticed: an ad whose ad page was never read
--     (no expiry date) and that no list page has shown for 30 days is taken as gone.

select cron.alter_job((select jobid from cron.job where jobname = 'backfill-weekly'), active := false);

create or replace function public.details_next(p_limit integer)
returns table(id text, slug text) language sql set search_path to 'public' as $$
  select l.id, l.slug from listings l
  where l.status = 'active'
    and ((l.detail_fetched_at is null and l.first_seen_at > now() - interval '2 days') or l.recheck_requested)
  order by case
             when l.detail_fetched_at is null and l.first_seen_at > now() - interval '1 hour' then 0
             when l.detail_fetched_at is null and l.feed in ('deals', 'suspicious', 'damaged') then 1
             when l.recheck_requested and l.feed in ('deals', 'suspicious', 'damaged') then 2
             when l.detail_fetched_at is null then 3
             else 4
           end,
           l.first_seen_at desc, l.id
  limit p_limit;
$$;

create or replace function public.llm_next(p_limit int) returns jsonb
language plpgsql set search_path = public as $$
declare s app_settings; v jsonb; v_ready int; v_oldest timestamptz;
begin
  select * into s from app_settings where id = 1;
  if not s.llm_enabled then return null; end if;
  if (select count(*) from llm_calls where at > now() - interval '24 hours') >= s.llm_daily_cap then return null; end if;
  if exists (select 1 from llm_calls where status = 429 and at > now() - interval '15 minutes') then return null; end if;
  if (select count(*) = 3 and bool_and(error is not null) and max(at) > now() - interval '10 minutes'
      from (select error, at from llm_calls order by id desc limit 3) x) then return null; end if;

  -- a full batch, or the longest-waiting ad has waited 10 minutes (alerts wait up to 15 for the check)
  select count(*), min(detail_fetched_at) into v_ready, v_oldest from (
    select l.detail_fetched_at from listings l
    where l.status = 'active' and l.llm_checked_at is null and l.detail_fetched_at is not null and not l.is_not_phone
      and l.posted_at > now() - interval '20 days'
      and (l.posted_at > now() - interval '3 days' or l.feed in ('deals', 'suspicious', 'damaged'))
      and l.llm_attempts < 3
      and (l.llm_claimed_at is null or l.llm_claimed_at < now() - interval '3 minutes')
    order by l.posted_at desc
    limit p_limit
  ) q;
  if v_ready = 0 or (v_ready < p_limit and v_oldest > now() - interval '10 minutes') then return null; end if;

  with pick as (
    select l.id from listings l
    where l.status = 'active' and l.llm_checked_at is null and l.detail_fetched_at is not null and not l.is_not_phone
      and l.posted_at > now() - interval '20 days'
      and (l.posted_at > now() - interval '3 days' or l.feed in ('deals', 'suspicious', 'damaged'))
      and l.llm_attempts < 3
      and (l.llm_claimed_at is null or l.llm_claimed_at < now() - interval '3 minutes')
    order by l.posted_at desc
    limit p_limit
    for update skip locked
  ), claimed as (
    update listings l set llm_claimed_at = now(), llm_attempts = l.llm_attempts + 1
    from pick where l.id = pick.id
    returning l.id, l.category_id, l.title, l.description, l.condition, l.price_lkr
  )
  select jsonb_build_object('model', s.llm_model, 'ads', coalesce(jsonb_agg(to_jsonb(c)), '[]')) into v from claimed c;
  return v;
end $$;

create or replace function public.maintain_listings() returns jsonb
language plpgsql set search_path to 'public' as $$
declare v_expired int; v_gone int; v_recheck int; v_slimmed int;
begin
  -- ikman ads expire ~60 days after posting (deactivates_at from the ad page)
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

  -- removed for 30+ days: keep identity, price and dates (price history, trends), clear the bulky fields
  update listings set description = null, attrs = null, image_ids = '{}', details = null
  where status = 'removed' and last_seen_at < now() - interval '30 days'
    and (description is not null or attrs is not null or cardinality(image_ids) > 0);
  get diagnostics v_slimmed = row_count;

  return jsonb_build_object('expired', v_expired, 'gone', v_gone, 'recheck', v_recheck, 'slimmed', v_slimmed);
end $$;
