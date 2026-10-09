-- AI check: every new ad, nothing older than 20 days, full batches.
--  * Which ads: any active ad posted in the last 20 days whose ad page has been read (the AI needs the
--    description) and that the AI hasn't read yet, newest first. New ads come first by that order; the
--    rest of the 20 days fills spare capacity. Before, only ads already in a feed (or 5% under market)
--    were read, so most new ads never were.
--  * Full batches: wait until 10 ads are ready unless one has waited 10 minutes. Before, a request was
--    sent every minute with whatever was waiting (2.8 ads per request on 8 Oct), so the 200 requests a
--    day ran out with few ads read. ~1,000 new ads a day now need ~100 requests.
--  * Runs every 5 minutes (was every minute), and finds its ads through a small index instead of
--    reading the whole listings table.

create index if not exists listings_llm_queue on public.listings (posted_at desc)
  where status = 'active' and llm_checked_at is null and detail_fetched_at is not null and not is_not_phone;

create or replace function public.llm_next(p_limit int) returns jsonb
language plpgsql set search_path = public as $$
declare s app_settings; v jsonb; v_ready int; v_oldest timestamptz;
begin
  select * into s from app_settings where id = 1;
  if not s.llm_enabled then return null; end if;
  if (select count(*) from llm_calls where at > now() - interval '24 hours') >= s.llm_daily_cap then return null; end if;
  -- rate limited: wait 15 min; 3 failures in a row: wait 10 min
  if exists (select 1 from llm_calls where status = 429 and at > now() - interval '15 minutes') then return null; end if;
  if (select count(*) = 3 and bool_and(error is not null) and max(at) > now() - interval '10 minutes'
      from (select error, at from llm_calls order by id desc limit 3) x) then return null; end if;

  -- a full batch, or the longest-waiting ad has waited 10 minutes (alerts wait up to 15 for the check)
  select count(*), min(detail_fetched_at) into v_ready, v_oldest from (
    select l.detail_fetched_at from listings l
    where l.status = 'active' and l.llm_checked_at is null and l.detail_fetched_at is not null and not l.is_not_phone
      and l.posted_at > now() - interval '20 days'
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

select cron.alter_job((select jobid from cron.job where jobname = 'llm-check'), schedule := '*/5 * * * *');
