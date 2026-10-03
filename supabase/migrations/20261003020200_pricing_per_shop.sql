-- Dedupe per shop instead of per shop + price: dealers repost the same phone 100+ times with
-- prices nudged by a rupee, so a shop counts once per phone (its median price) and private
-- sellers once per ad.
-- Clean asking prices per used product -> price_stats.
--   clean = active, priced, used/refurbished, not defective / locked / replica / not-a-phone
--   one sample per shop + product (the shop's median), one per ad for private sellers
--   drop prices outside 3x IQR fences, need min_sample_size left,
--   median / p25 / p75 with linear interpolation, mean trimmed 10% each side.
create or replace function public.recompute_price_stats() returns int
language plpgsql set search_path = public as $$
declare v_min int; v_n int;
begin
  select min_sample_size into v_min from app_settings where id = 1;

  create temp table _stats on commit drop as
  with clean as (
    select l.product_id, percentile_cont(0.5) within group (order by l.price_lkr)::numeric as p
    from listings l join products pr on pr.id = l.product_id and pr.condition_class = 'used'
    where l.status = 'active' and l.price_lkr is not null
      and not l.is_defective and not l.is_locked and not l.is_replica and not l.is_not_phone
    group by l.product_id, coalesce('shop:' || l.shop_name, l.id)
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
         round((percentile_cont(0.5) within group (order by p))::numeric)::int as median,
         round((percentile_cont(0.25) within group (order by p))::numeric)::int as p25,
         round((percentile_cont(0.75) within group (order by p))::numeric)::int as p75,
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
