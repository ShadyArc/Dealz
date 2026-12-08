-- Cheaper scoring and market prices, second pass (8 Dec). Measured after 20261208020000_cheaper_jobs.
-- The database server is short of memory: reading table pages Postgres already holds in its cache
-- takes about 0.5 ms a page (the whole ads table, 14,400 pages: 6-9 s), while CPU-only work runs at
-- normal speed. So what costs most now is reading many pages. What still read the whole ads table:
--
--   1. Deal scoring (score_listings) whenever ads were queued, i.e. after every ikman scan. Removed
--      ads are unscored too, so the planner guessed the queue at ~23,000 ads and joined it by reading
--      every ad. The queue is now read first (listings_unscored_idx, a few pages) and handed to the
--      query as a list of ids, so the planner sees how many there are and looks each one up
--      (EXPLAIN: cost 145 instead of 23,111). Same ads scored: the query still checks each one is
--      active and unscored.
--   2. The deals count in each scoring result (~1,300 page reads, ~0.8 s). Only the crawler's run note
--      ("deals N") and the market-price run record use it, so refresh_pricing adds it; the scoring
--      run every 10 minutes no longer counts.
--   3. Market prices (recompute_price_stats) read the ~36,000 active ads in index order: 34,000 page
--      reads in random order, 14-31 s. Without plain index scans it reads them in table order (bitmap
--      heap scan): 13,800 page reads, 1.6 s. Same rows, same results.
--
-- Patched in place from the live definitions, as 20261208020000_cheaper_jobs does; the migration stops
-- if a text to replace isn't found exactly once.

set lock_timeout = '5s';

create function pg_temp.replace_once(p_src text, p_old text, p_new text, p_what text) returns text
language plpgsql as $$
begin
  if p_old = '' or (length(p_src) - length(replace(p_src, p_old, ''))) / length(p_old) <> 1 then
    raise exception '%: live definition differs from what this migration expects (%)', p_what, left(p_old, 60);
  end if;
  return replace(p_src, p_old, p_new);
end $$;

-- 1 and 2. score_listings
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.score_listings()'::regprocedure);
  d := pg_temp.replace_once(d, 'v_waited int := 0;', 'v_waited int := 0; v_queue text[];', 'score_listings');
  d := pg_temp.replace_once(d,
$o$    -- the queue (listings_unscored_idx), or every active ad after a settings change
    select l.id from listings l where l.status = 'active' and l.scored_at is null$o$,
$r$    -- the queue (read above), or every active ad after a settings change
    select l.id from listings l where l.id = any (v_queue) and l.status = 'active' and l.scored_at is null$r$,
    'score_listings');
  d := pg_temp.replace_once(d,
$o$  return jsonb_build_object('changed', v_changed, 'full', v_full,
    'deals', (select count(*) from listings where status = 'active' and feed = 'deals'));$o$,
$r$  -- the deals count ("deals N" in the crawler's run note) is added by refresh_pricing
  return jsonb_build_object('changed', v_changed, 'full', v_full);$r$,
    'score_listings');
  d := pg_temp.replace_once(d, '  with moved as (',
$r$  -- the queue (listings_unscored_idx) as a list of ids, so the planner sees how many there are: its
  -- guess from the table statistics was ~23,000 (removed ads are unscored too), so it read every ad
  select array_agg(l.id) into v_queue from listings l where l.status = 'active' and l.scored_at is null;

  with moved as ($r$,
    'score_listings');
  execute d;
end $do$;

-- 2. refresh_pricing: the deals count, for the crawler's run note and the stats run record
do $do$
declare d text;
begin
  d := pg_get_functiondef('public.refresh_pricing()'::regprocedure);
  d := pg_temp.replace_once(d, 'return score_listings();',
    $r$return score_listings() || jsonb_build_object('deals', (select count(*) from listings where status = 'active' and feed = 'deals'));$r$,
    'refresh_pricing');
  d := pg_temp.replace_once(d, 'v_scores := score_listings();',
    $r$v_scores := score_listings() || jsonb_build_object('deals', (select count(*) from listings where status = 'active' and feed = 'deals'));$r$,
    'refresh_pricing');
  execute d;
end $do$;

-- 3. recompute_price_stats: read the active ads in table order
alter function public.recompute_price_stats() set enable_indexscan = off;
