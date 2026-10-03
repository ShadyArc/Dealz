-- Market price = what private sellers ask. Shops ask ~9% more than private sellers for the same
-- phone (warranty, margin), and most ads are from shops, so their prices pushed the market up and
-- made ordinary ads look like deals. Each refresh measures the typical shop markup per brand
-- (median of shop median / private median over models with 5+ of each; all brands together when a
-- brand has fewer than 5 such models), clamps it to 1.00-1.25, and divides shop samples by it
-- before the usual one-sample-per-shop median with 3xIQR fences.

alter table public.price_stats add column shop_markup numeric;   -- the factor used for this model

create or replace function public.recompute_price_stats() returns int
language plpgsql set search_path = public as $$
declare v_min int; v_n int;
begin
  select min_sample_size into v_min from app_settings where id = 1;

  create temp table _stats on commit drop as
  with raw as (
    -- one sample per shop (its median), one per private ad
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
    select r.product_id,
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
    select c.product_id, c.p, c.markup,
           row_number() over (partition by c.product_id order by c.p) as rn,
           count(*) over (partition by c.product_id) as n
    from clean c join fences f using (product_id)
    where c.p between f.q1 - 3 * (f.q3 - f.q1) and f.q3 + 3 * (f.q3 - f.q1)
  )
  select product_id, max(n)::int as n, max(markup) as markup,
         round((percentile_cont(0.5) within group (order by p))::numeric)::int as median,
         round((percentile_cont(0.25) within group (order by p))::numeric)::int as p25,
         round((percentile_cont(0.75) within group (order by p))::numeric)::int as p75,
         round(avg(p) filter (where rn > floor(n * 0.1) and rn <= n - floor(n * 0.1)))::int as trimmed_mean
  from kept group by product_id having max(n) >= v_min;

  insert into price_stats (product_id, computed_at, sample_size, median, p25, p75, trimmed_mean, shop_markup)
  select product_id, now(), n, median, p25, p75, trimmed_mean, round(markup, 3) from _stats
  on conflict (product_id) do update set
    computed_at = excluded.computed_at, sample_size = excluded.sample_size, median = excluded.median,
    p25 = excluded.p25, p75 = excluded.p75, trimmed_mean = excluded.trimmed_mean, shop_markup = excluded.shop_markup;
  -- products that no longer have enough clean ads keep their last numbers but stop counting (n = 0)
  update price_stats s set sample_size = 0, computed_at = now()
  where sample_size > 0 and not exists (select 1 from _stats t where t.product_id = s.product_id);

  select count(*) into v_n from _stats;
  return v_n;
end $$;
