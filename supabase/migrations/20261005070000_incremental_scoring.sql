-- Less disk work for the same feeds (the Disk IO budget ran out on 5 Oct and the app timed out).
-- Measured over ~20 h: listings was rewritten 1.2 million times for 58,000 rows, mostly by
-- score_listings, which re-scored every active ad up to three times every 5 minutes and rewrote an
-- ad whenever its market median moved by a rupee (every index of the table rewritten each time).
--
--   1. score_listings only looks at ads that changed (a trigger clears scored_at when price, product,
--      faults or status change) and ads whose market numbers changed (price_stats.changed_at). Deal
--      levels changed in Settings (app-wide): everything is re-scored once, as before.
--   2. An ad is only rewritten when its feed or level changes, or its stored % moves by 1 point or
--      more. The stored % is only a pre-filter (ads below market, AI check order); the app's
--      numbers are worked out live in my_feed / my_deals, so they are exact as before.
--   3. Removed ads leave the feeds in the trigger (no scan of all removed ads every run).
--   4. recompute_price_stats builds its result in one statement instead of a temp table (creating
--      and dropping a temp table writes to the system catalogs every run).
--   5. fillfactor 85: room on each page for an updated row, so more updates skip the indexes.

set lock_timeout = '5s';

alter table public.listings set (fillfactor = 85);

alter table public.price_stats add column if not exists changed_at timestamptz not null default now();

create table if not exists public.score_state (
  id int primary key default 1 check (id = 1),
  last_run_at timestamptz,
  settings_hash text
);
alter table public.score_state enable row level security;   -- internal: no policies, server functions only
insert into public.score_state (id) values (1) on conflict do nothing;

-- Ads whose score inputs change are queued for scoring; removed ads leave the feeds at once.
create or replace function public.listings_mark_unscored() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  new.scored_at := null;
  if new.status <> 'active' then new.feed := null; new.tier := null; end if;
  return new;
end $$;

create or replace trigger listings_mark_unscored
  before update of price_lkr, product_id, status, category_id, is_defective, is_locked, is_replica, is_not_phone, defect_severity
  on public.listings for each row
  when (old.price_lkr is distinct from new.price_lkr or old.product_id is distinct from new.product_id
        or old.status is distinct from new.status or old.category_id is distinct from new.category_id
        or old.is_defective is distinct from new.is_defective or old.is_locked is distinct from new.is_locked
        or old.is_replica is distinct from new.is_replica or old.is_not_phone is distinct from new.is_not_phone
        or old.defect_severity is distinct from new.defect_severity)
  execute function public.listings_mark_unscored();

create or replace function public.score_listings() returns jsonb
language plpgsql set search_path to 'public' set work_mem to '32MB' as $$
declare s app_settings; st score_state; v_now timestamptz := clock_timestamp(); v_hash text; v_full boolean; v_changed int;
begin
  select * into s from app_settings where id = 1;
  -- one run at a time (the poll and the alert job both score)
  select * into st from score_state where id = 1 for update;
  v_hash := md5(concat_ws('|', s.deal_tiers::text, s.gpu_deal_tiers::text, s.damaged_tiers::text,
                          s.suspicious_cutoff_pct::text, s.damaged_min_severity));
  v_full := st.last_run_at is null or st.settings_hash is distinct from v_hash;

  with moved as (   -- markets whose numbers changed since the last run
    select product_id from price_stats where changed_at > coalesce(st.last_run_at, '-infinity')
  ), todo as (
    select l.id from listings l where l.status = 'active' and (v_full or l.scored_at is null)
    union
    select l.id from moved m
      join products pu on pu.id = m.product_id
      join products p on p.category_id = pu.category_id and p.brand = pu.brand and p.model = pu.model
        and p.storage_gb = pu.storage_gb
      join listings l on l.product_id = p.id and l.status = 'active'
  ), scored as (
    select l.id,
           case when l.price_lkr is null or st2.median is null then null
                else round((st2.median - l.price_lkr)::numeric / st2.median * 100, 1) end as pct,
           st2.median - l.price_lkr as gap,
           l.is_replica or l.is_not_phone as excluded,
           -- faults below the owner's threshold stay in the normal feeds (the app tags them)
           (l.is_defective or l.is_locked)
             and severity_rank(coalesce(l.defect_severity, 'critical')) >= severity_rank(s.damaged_min_severity) as damaged,
           case when l.category_id = 9021 then s.gpu_deal_tiers else s.deal_tiers end as tiers
    from todo t
    join listings l on l.id = t.id
    left join products p on p.id = l.product_id
    left join products pu on pu.category_id = p.category_id and pu.brand = p.brand and pu.model = p.model
      and pu.storage_gb = p.storage_gb and pu.condition_class = 'used'
    left join price_stats st2 on st2.product_id = pu.id and st2.sample_size > 0
  ), routed as (
    select id, pct,
           case
             when pct is null or excluded then 'none'
             when damaged then case when tier_for(pct, gap, s.damaged_tiers) is null then 'none' else 'damaged' end
             when pct > s.suspicious_cutoff_pct then 'suspicious'
             when tier_for(pct, gap, tiers) is null then 'none'
             else 'deals'
           end as feed,
           case
             when pct is null or excluded then null
             when damaged then tier_for(pct, gap, s.damaged_tiers)
             when pct > s.suspicious_cutoff_pct then null
             else tier_for(pct, gap, tiers)
           end as tier
    from scored
  ), changed as (
    update listings l set feed = r.feed, tier = r.tier, pct_below_median = r.pct, scored_at = v_now
    from routed r
    where l.id = r.id
      and (l.scored_at is null
           or (l.feed, l.tier) is distinct from (r.feed, r.tier)
           or (l.pct_below_median is null) <> (r.pct is null)
           or abs(l.pct_below_median - r.pct) >= 1)
    returning 1
  )
  select count(*) into v_changed from changed;

  update score_state set last_run_at = v_now, settings_hash = v_hash where id = 1;

  return jsonb_build_object('changed', v_changed, 'full', v_full,
    'deals', (select count(*) from listings where status = 'active' and feed = 'deals'));
end $$;

-- Same statistics as before, built in one statement (no temp table); changed_at marks real changes.
create or replace function public.recompute_price_stats() returns int
language plpgsql set search_path to 'public' set work_mem to '32MB' as $$
declare v_min int; v_n int;
begin
  select min_sample_size into v_min from app_settings where id = 1;

  with raw as (
    select l.product_id, pr.brand, l.shop_name is not null as shop,
           percentile_cont(0.5) within group (order by l.price_lkr)::numeric as p
    from listings l join products pr on pr.id = l.product_id and pr.condition_class = 'used'
    where l.status = 'active' and l.price_lkr is not null
      and not l.is_defective and not l.is_locked and not l.is_replica and not l.is_not_phone
    group by l.product_id, pr.brand, l.shop_name is not null, coalesce('shop:' || l.shop_name, l.id)
  ), ratios as (
    select product_id, brand,
           (percentile_cont(0.5) within group (order by p) filter (where shop))
             / nullif(percentile_cont(0.5) within group (order by p) filter (where not shop), 0) as r
    from raw group by product_id, brand
    having count(*) filter (where shop) >= 5 and count(*) filter (where not shop) >= 5
  ), brand_markup as (
    select brand, percentile_cont(0.5) within group (order by r) as m, count(*) as n from ratios group by brand
  ), overall as (
    select coalesce(percentile_cont(0.5) within group (order by r), 1.0) as m from ratios
  ), clean as (
    select r.product_id, r.shop,
           least(1.25, greatest(1.0, case when bm.n >= 5 then bm.m else o.m end))::numeric as markup,
           case when r.shop then r.p / least(1.25, greatest(1.0, case when bm.n >= 5 then bm.m else o.m end))::numeric
                else r.p end as p
    from raw r cross join overall o left join brand_markup bm on bm.brand = r.brand
  ), fences as (
    select product_id,
           percentile_cont(0.25) within group (order by p) as q1,
           percentile_cont(0.75) within group (order by p) as q3
    from clean group by product_id having count(*) >= v_min
  ), kept as (
    select c.product_id, c.p, c.markup, c.shop,
           row_number() over (partition by c.product_id order by c.p) as rn,
           percent_rank() over (partition by c.product_id order by c.p) as pr,
           count(*) over (partition by c.product_id) as n
    from clean c join fences f using (product_id)
    where c.p between f.q1 - 3 * (f.q3 - f.q1) and f.q3 + 3 * (f.q3 - f.q1)
  ), stats as (
    select product_id, max(n)::int as n, max(markup) as markup,
           case when count(*) filter (where shop) >= 3
                then round((percentile_cont(0.5) within group (order by p * markup) filter (where shop))::numeric)::int end as shop_median,
           round((percentile_cont(0.5) within group (order by p))::numeric)::int as median,
           coalesce(round(avg(p) filter (where pr between 0.10 and 0.35))::int,
                    round((percentile_cont(0.25) within group (order by p))::numeric)::int) as low_price,
           round((percentile_cont(0.25) within group (order by p))::numeric)::int as p25,
           round((percentile_cont(0.75) within group (order by p))::numeric)::int as p75,
           round(avg(p) filter (where rn > floor(n * 0.1) and rn <= n - floor(n * 0.1)))::int as trimmed_mean
    from kept group by product_id having max(n) >= v_min
  ), upserted as (
    insert into price_stats (product_id, computed_at, changed_at, sample_size, median, p25, p75, trimmed_mean, shop_markup, shop_median, low_price)
    select product_id, now(), now(), n, median, p25, p75, trimmed_mean, round(markup, 3), shop_median, low_price from stats
    on conflict (product_id) do update set
      computed_at = excluded.computed_at, changed_at = excluded.changed_at, sample_size = excluded.sample_size,
      median = excluded.median, p25 = excluded.p25, p75 = excluded.p75, trimmed_mean = excluded.trimmed_mean,
      shop_markup = excluded.shop_markup, shop_median = excluded.shop_median, low_price = excluded.low_price
    where (price_stats.sample_size, price_stats.median, price_stats.p25, price_stats.p75, price_stats.trimmed_mean,
           price_stats.shop_markup, price_stats.shop_median, price_stats.low_price)
          is distinct from
          (excluded.sample_size, excluded.median, excluded.p25, excluded.p75, excluded.trimmed_mean,
           excluded.shop_markup, excluded.shop_median, excluded.low_price)
    returning 1
  ), gone as (   -- markets that no longer have enough sellers
    update price_stats ps set sample_size = 0, computed_at = now(), changed_at = now()
    where ps.sample_size > 0 and not exists (select 1 from stats t where t.product_id = ps.product_id)
    returning 1
  )
  select (select count(*) from stats) into v_n
  from (select count(*) from upserted) u, (select count(*) from gone) g;
  return v_n;
end $$;

-- Every previous run was a full one, so scoring is up to date: start counting from now.
update public.score_state set last_run_at = now(), settings_hash = (
  select md5(concat_ws('|', deal_tiers::text, gpu_deal_tiers::text, damaged_tiers::text,
                       suspicious_cutoff_pct::text, damaged_min_severity)) from public.app_settings where id = 1)
where id = 1;
