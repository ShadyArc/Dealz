-- Archive for old removed ads (8 Dec). Two-thirds of the ads table (66,000 of 102,000 rows) were ads
-- gone from ikman, mixed on the same pages as the live ones, so every job and feed read about three
-- times the pages it needed, on a server that is short of memory. Ads removed 30+ days ago now move to
-- listings_archive (with their price changes in price_history_archive): kept on disk for a future
-- price-history screen, never read by the jobs or the feeds.
--
--   - archive_old_listings(p_limit): moves up to p_limit ads removed 30+ days ago, with their price
--     history (their alert log, notifications_sent, goes: alerts only look back 7 days). The bulky
--     text fields are cleared, as purge_old_data already did after 30 days.
--   - purge_old_data (nightly) first saves the monthly price summary (rollup_monthly_prices), then
--     archives. Ads are no longer deleted after 180 days.
--   - ingest_list_items: an archived ad seen on ikman again is moved back first, so it keeps its first
--     sighting and price history instead of coming back as a new ad.
--
-- The archive tables copy the live tables' columns in the same order (insert ... select *): a column
-- added to listings or price_history later must be added to the archive table too.

set lock_timeout = '5s';

create table public.listings_archive (like public.listings including defaults);
alter table public.listings_archive add primary key (id);
create index listings_archive_product_idx on public.listings_archive (product_id);
alter table public.listings_archive enable row level security;

create table public.price_history_archive (like public.price_history including defaults);
alter table public.price_history_archive add primary key (listing_id, seen_at);
alter table public.price_history_archive enable row level security;

create function public.archive_old_listings(p_limit int default 5000) returns int
language plpgsql security definer set search_path = public as $$
declare v_ids text[]; v_n int;
begin
  select array_agg(id) into v_ids from (
    select id from listings where status = 'removed' and last_seen_at < now() - interval '30 days'
    limit p_limit) x;
  if v_ids is null then return 0; end if;

  insert into price_history_archive select h.* from price_history h where h.listing_id = any (v_ids)
  on conflict do nothing;
  -- price_history and notifications_sent rows go with the ad (on delete cascade)
  with moved as (delete from listings where id = any (v_ids) returning *)
  insert into listings_archive select * from moved
  on conflict (id) do nothing;
  get diagnostics v_n = row_count;

  update listings_archive set description = null, attrs = null, image_ids = '{}', details = null
  where id = any (v_ids) and (description is not null or attrs is not null or cardinality(image_ids) > 0
                              or details is not null);
  return v_n;
end $$;
revoke all on function public.archive_old_listings(int) from public, anon, authenticated;

create or replace function public.purge_old_data() returns jsonb
language plpgsql security definer set search_path = public, cron as $$
declare v_months int; v_archived int := 0; v_batch int; v_runs int; v_cron int;
begin
  -- the monthly price summary first, while the ads about to be archived still count
  v_months := rollup_monthly_prices();

  -- removed 30+ days ago: to listings_archive, in batches
  loop
    v_batch := archive_old_listings(5000);
    v_archived := v_archived + v_batch;
    exit when v_batch < 5000;
  end loop;

  delete from scrape_runs r where r.started_at < now() - interval '30 days'
    and not exists (select 1 from backfill_slices s where s.run_id = r.id and s.status = 'pending');
  get diagnostics v_runs = row_count;

  -- pg_cron run log older than 7 days, at most 50,000 rows a night (the first nights catch up)
  delete from cron.job_run_details where runid in (
    select runid from cron.job_run_details where end_time < now() - interval '7 days'
    order by runid limit 50000);
  get diagnostics v_cron = row_count;

  return jsonb_build_object('months', v_months, 'archived', v_archived, 'runs', v_runs, 'cron_log', v_cron);
end $$;

-- ingest_list_items: bring back an archived ad seen on ikman again
create temp table _patch as select pg_get_functiondef('public.ingest_list_items(bigint,jsonb)'::regprocedure) d;
do $do$
declare d text := (select d from _patch);
  v_old text := '  drop table if exists _in; -- a second call in the same transaction';
begin
  if (length(d) - length(replace(d, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'ingest_list_items: live definition differs from what this migration expects';
  end if;
  execute replace(d, v_old, $r$  -- an ad archived 30+ days after it was removed (archive_old_listings), on ikman again: move it
  -- back first, so it keeps its first sighting and price history
  if exists (select 1 from listings_archive a where a.id in (select r ->> 'id' from jsonb_array_elements(p_items) r)) then
    with back as (delete from listings_archive a
                  where a.id in (select r ->> 'id' from jsonb_array_elements(p_items) r) returning a.*)
    insert into listings select * from back on conflict (id) do nothing;
    with back as (delete from price_history_archive h
                  where h.listing_id in (select r ->> 'id' from jsonb_array_elements(p_items) r) returning h.*)
    insert into price_history select * from back on conflict do nothing;
  end if;

$r$ || v_old);
end $do$;
drop table _patch;

-- Run once by hand on 8 Dec after this migration (not repeatable here: VACUUM can't run in a migration's
-- transaction): archive_old_listings(5000) until it returned under 5000 (62,207 ads, 63,910 price
-- changes moved); dropped the invalid, unused listings_below_market index and its four failed
-- _ccnew rebuilds; vacuum (full, analyze) public.listings: 155 MB -> 84 MB (heap 113 -> 67 MB).
