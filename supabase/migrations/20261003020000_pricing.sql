-- M2: pricing engine in SQL. Mirrors scraper/src/pricing.ts (computeStats / bucket), the
-- unit-tested reference; keep the two in step (parity was checked on live data, docs/m2-pricing.md).
-- Settings come from public.app_settings, so tier changes apply on the next refresh.
--
-- Used phones only (owner decision): market prices come from used/refurbished ads, and every
-- ad, including ones listed "Brand New", is compared with the USED median of the same
-- model + storage. Genuine new phones sit above it and never surface; "Brand New" ads priced
-- like used phones (often used phones in "brand new condition") do, and the app badges them.

-- Highest tier whose minPct the value meets ([{"name":"Deal","minPct":10}, ...]).
create function public.tier_for(p_pct numeric, p_tiers jsonb) returns text
language sql immutable set search_path = public as $$
  select t->>'name' from jsonb_array_elements(p_tiers) t
  where p_pct >= (t->>'minPct')::numeric
  order by (t->>'minPct')::numeric desc
  limit 1;
$$;

-- Clean asking prices per used product -> price_stats.
--   clean = active, priced, used/refurbished, not defective / locked / replica / not-a-phone
--   drop prices outside 3x IQR fences, need min_sample_size left,
--   median / p25 / p75 with linear interpolation, mean trimmed 10% each side.
create function public.recompute_price_stats() returns int
language plpgsql set search_path = public as $$
declare v_min int; v_n int;
begin
  select min_sample_size into v_min from app_settings where id = 1;

  create temp table _stats on commit drop as
  with clean as (
    select l.product_id, l.price_lkr::numeric as p
    from listings l join products pr on pr.id = l.product_id and pr.condition_class = 'used'
    where l.status = 'active' and l.price_lkr is not null
      and not l.is_defective and not l.is_locked and not l.is_replica and not l.is_not_phone
  ), fences as (
    select product_id,
           percentile_cont(0.25) within group (order by p) as q1,
           percentile_cont(0.75) within group (order by p) as q3
    from clean group by product_id having count(*) >= v_min
  ), kept as (
    select c.product_id, c.p,
           row_number() over (partition by c.product_id order by c.p) as rn,
           count(*) over (partition by c.product_id) as n
    from clean c join fences f using (product_id)
    where c.p between f.q1 - 3 * (f.q3 - f.q1) and f.q3 + 3 * (f.q3 - f.q1)
  )
  select product_id, max(n)::int as n,
         round(percentile_cont(0.5) within group (order by p))::int as median,
         round(percentile_cont(0.25) within group (order by p))::int as p25,
         round(percentile_cont(0.75) within group (order by p))::int as p75,
         round(avg(p) filter (where rn > floor(n * 0.1) and rn <= n - floor(n * 0.1)))::int as trimmed_mean
  from kept group by product_id having max(n) >= v_min;

  insert into price_stats (product_id, computed_at, sample_size, median, p25, p75, trimmed_mean)
  select product_id, now(), n, median, p25, p75, trimmed_mean from _stats
  on conflict (product_id) do update set
    computed_at = excluded.computed_at, sample_size = excluded.sample_size, median = excluded.median,
    p25 = excluded.p25, p75 = excluded.p75, trimmed_mean = excluded.trimmed_mean;
  -- products that no longer have enough clean ads keep their last numbers but drop out (n = 0)
  update price_stats s set sample_size = 0, computed_at = now()
  where sample_size > 0 and not exists (select 1 from _stats t where t.product_id = s.product_id);

  select count(*) into v_n from _stats;
  return v_n;
end $$;

-- Route every active listing to a feed (pricing.ts bucket()), against the used median:
--   no price / no used stats / replica / not a phone -> none
--   defective (incl. locked) -> damaged tier by % below the clean median, else none
--   more than suspicious_cutoff_pct below -> suspicious
--   otherwise the highest deal tier, else none
create function public.score_listings() returns jsonb
language plpgsql set search_path = public as $$
declare s app_settings; v jsonb;
begin
  select * into s from app_settings where id = 1;

  with scored as (
    select l.id,
           case when l.price_lkr is null or st.median is null then null
                else round((st.median - l.price_lkr)::numeric / st.median * 100, 1) end as pct,
           l.is_replica or l.is_not_phone as excluded,
           l.is_defective or l.is_locked as damaged
    from listings l
    left join products p on p.id = l.product_id
    left join products pu on pu.category_id = p.category_id and pu.brand = p.brand and pu.model = p.model
      and pu.storage_gb = p.storage_gb and pu.condition_class = 'used'
    left join price_stats st on st.product_id = pu.id and st.sample_size > 0
    where l.status = 'active'
  ), routed as (
    select id, pct,
           case
             when pct is null or excluded then 'none'
             when damaged then case when tier_for(pct, s.damaged_tiers) is null then 'none' else 'damaged' end
             when pct > s.suspicious_cutoff_pct then 'suspicious'
             when tier_for(pct, s.deal_tiers) is null then 'none'
             else 'deals'
           end as feed,
           case
             when pct is null or excluded then null
             when damaged then tier_for(pct, s.damaged_tiers)
             when pct > s.suspicious_cutoff_pct then null
             else tier_for(pct, s.deal_tiers)
           end as tier
    from scored
  ), changed as (
    update listings l set feed = r.feed, tier = r.tier, pct_below_median = r.pct, scored_at = now()
    from routed r
    where l.id = r.id
      and (l.feed, l.tier, l.pct_below_median) is distinct from (r.feed, r.tier, r.pct)
    returning l.feed
  )
  select jsonb_build_object('changed', count(*)) into v from changed;

  -- removed ads leave every feed
  update listings set feed = null, tier = null where status = 'removed' and feed is not null;

  return v || coalesce((select jsonb_object_agg(coalesce(feed, 'unscored'), n)
               from (select feed, count(*) n from listings where status = 'active' group by feed) x), '{}');
end $$;

-- Stats then scores, logged in scrape_runs (kind 'stats').
create function public.refresh_pricing() returns jsonb
language plpgsql set search_path = public as $$
declare v_run bigint; v_products int; v_scores jsonb;
begin
  insert into scrape_runs (kind, status) values ('stats', 'running') returning id into v_run;
  v_products := recompute_price_stats();
  v_scores := score_listings();
  update scrape_runs set status = 'done', finished_at = now(), pages = v_products,
         deals_found = coalesce((v_scores->>'deals')::int, 0), note = v_scores::text
  where id = v_run;
  return jsonb_build_object('products_with_stats', v_products) || v_scores;
end $$;

revoke all on function public.recompute_price_stats() from public, anon, authenticated;
revoke all on function public.score_listings() from public, anon, authenticated;
revoke all on function public.refresh_pricing() from public, anon, authenticated;
grant execute on function public.recompute_price_stats() to service_role;
grant execute on function public.score_listings() to service_role;
grant execute on function public.refresh_pricing() to service_role;

-- Market stats an ad is compared with: the used product of its model + storage.
create view public.listing_market with (security_invoker = true) as
select l.id as listing_id, pu.id as market_product_id, s.median, s.p25, s.p75, s.sample_size
from listings l
join products p on p.id = l.product_id
join products pu on pu.category_id = p.category_id and pu.brand = p.brand and pu.model = p.model
  and pu.storage_gb = p.storage_gb and pu.condition_class = 'used'
join price_stats s on s.product_id = pu.id and s.sample_size > 0;

-- Manual sanity check of the best deals (plan M2: "review CSV of top deals").
create view public.deal_review with (security_invoker = true) as
select l.feed, l.tier, l.pct_below_median, l.price_lkr, m.median, m.p25, m.p75, m.sample_size,
       l.brand, l.model, l.storage_gb, l.condition as listed_condition, l.title, l.defect_reasons, l.soft_notes,
       l.is_member, l.location_district, l.detail_fetched_at is not null as has_ad_page, l.url
from listings l
join listing_market m on m.listing_id = l.id
where l.status = 'active' and l.feed in ('deals', 'suspicious', 'damaged');

-- The app's feed: market numbers are the used median the ad was scored against;
-- condition = 'new' means "listed as Brand New" (badge it).
create or replace view public.deal_feed with (security_invoker = true) as
select l.id, l.url, l.slug, l.title, l.brand, l.model, l.storage_gb, l.condition, l.price_lkr,
       l.location_city, l.location_district, l.is_member, l.is_verified, l.shop_name,
       l.image_base, l.image_ids, l.posted_at, l.first_seen_at, l.view_count,
       l.feed, l.tier, l.pct_below_median, l.defect_severity, l.defect_reasons, l.soft_notes, l.is_locked,
       m.median, m.p25, m.p75, m.sample_size
from public.listings l
left join public.listing_market m on m.listing_id = l.id
where l.status = 'active' and l.feed in ('deals', 'suspicious', 'damaged');

-- Reprice every 10 minutes (cheap: one pass over the active listings).
select cron.schedule('refresh-pricing', '*/10 * * * *', $$ select public.refresh_pricing(); $$);
