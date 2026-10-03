-- Ad pages (descriptions, faults, town) for the ads the app actually shows come first, and the
-- description pass no longer waits for a running backfill: even minutes read ad pages, odd
-- minutes continue the backfill (polls still take precedence when due).

-- Order: 0 new ads from the poll, 1 never-checked ads in a feed, 2 re-checks of ads in a feed,
--        3 the rest of the backlog (newest first), 4 other re-checks
create or replace function public.details_next(p_limit int) returns table (id text, slug text)
language sql set search_path = public as $$
  select l.id, l.slug from listings l
  where l.status = 'active' and (l.detail_fetched_at is null or l.recheck_requested)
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

-- same name: replaces the M3 job
select cron.schedule('crawl-tick', '* * * * *', $$
  select case
    when (select scanning_paused from public.app_settings where id = 1) then null
    when public.poll_due() then public.crawl_invoke('poll')
    when extract(minute from now())::int % 2 = 0
      and exists (select 1 from public.listings where status = 'active' and (detail_fetched_at is null or recheck_requested))
      then public.crawl_invoke('details')
    when exists (select 1 from public.scrape_runs where kind = 'backfill' and status = 'running')
      then public.crawl_invoke('backfill')
  end;
$$);
