-- Fewer, cheaper requests when the Deals and Damaged tabs open (7 Dec: the app sent 7-8 heavy
-- requests at once, the small compute ran them all at the same time and most hit the 8 s limit).
--
--   1. my_feed_counts: the ad counts of every feed and level in one pass over my_deals, with the
--      app's filters. Replaces one my_deals count per level (5 requests on Deals, 3-4 on Damaged).
--      Same rows as before: my_deals with the same filters, grouped by feed and level.
--   2. An index on scrape_runs for "updated x ago" (the newest finished poll); the app now reads only
--      that column of scraper_health, not the whole view (which counts the ads table 4 ways, ~7 s).

set lock_timeout = '5s';

create or replace function public.my_feed_counts(
  p_category_id int,
  p_district text default null,
  p_brands text[] default null,
  p_min_price int default null,
  p_max_price int default null,
  p_show_locked boolean default true
) returns jsonb
language plpgsql stable security invoker set search_path = public as $$
declare
  w text := 'feed in (''deals'', ''suspicious'', ''damaged'') and category_id = $1';
  r jsonb;
begin
  -- only the filters in use, so the planner can take the category index (a plain SQL function
  -- with "p is null or ..." filters planned a slow full read: ~5-18 s against 0.3 s)
  if p_district is not null then w := w || ' and location_district = $2'; end if;
  if coalesce(cardinality(p_brands), 0) > 0 then w := w || ' and brand = any ($3)'; end if;
  if p_min_price is not null then w := w || ' and price_lkr >= $4'; end if;
  if p_max_price is not null then w := w || ' and price_lkr <= $5'; end if;
  if not p_show_locked then w := w || ' and (feed <> ''damaged'' or not is_locked)'; end if;
  -- {"deals": {"all": 651, "AAA": 12, ...}, "suspicious": {"all": 40, "-": 40}, "damaged": {...}}
  execute format($q$
    select coalesce(jsonb_object_agg(feed, levels), '{}'::jsonb)
    from (
      select feed, jsonb_object_agg(coalesce(tier, '-'), n) || jsonb_build_object('all', sum(n)) as levels
      from (select feed, tier, count(*) as n from my_deals where %s group by feed, tier) per_level
      group by feed
    ) per_feed $q$, w)
  into r
  using p_category_id, p_district, p_brands, p_min_price, p_max_price;
  return r;
end $$;
revoke all on function public.my_feed_counts(int, text, text[], int, int, boolean) from public, anon;
grant execute on function public.my_feed_counts(int, text, text[], int, int, boolean) to authenticated;

create index if not exists scrape_runs_kind_started_idx on public.scrape_runs (kind, started_at desc);
