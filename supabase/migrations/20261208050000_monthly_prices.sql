-- Monthly price summary per phone model (8 Dec), so old ads can be deleted without losing how prices
-- moved. One row per product (model + storage + new/used), month and kind:
--   working  - not defective, not locked, not a replica
--   damaged  - defective or network-locked (not a replica)
-- with the number of ads, the median, the 25th / 75th percentile, the average, min and max asking price.
--
-- The month is the month the ad was posted on ikman (the date from the ad page), or the month the
-- crawler first saw it when the ad page was never read; Sri Lanka time.
--
-- rollup_monthly_prices() recomputes every month from the ads still in the table. Old ads get deleted
-- over time, so a month is only replaced when the new figures cover at least as many ads as the stored
-- ones: a month keeps the summary taken while all its ads were there.

create table if not exists public.monthly_prices (
  product_id bigint not null references public.products (id) on delete cascade,
  month date not null,
  kind text not null check (kind in ('working', 'damaged')),
  ads int not null,
  median int,
  p25 int,
  p75 int,
  avg_price int,
  min_price int,
  max_price int,
  computed_at timestamptz not null default now(),
  primary key (product_id, month, kind)
);
alter table public.monthly_prices enable row level security;
grant select on public.monthly_prices to authenticated;
create policy monthly_prices_read on public.monthly_prices for select to authenticated using (true);

create or replace function public.rollup_monthly_prices() returns int
language plpgsql security definer set search_path = public set work_mem = '32MB' set enable_indexscan = off as $$
declare v_n int;
begin
  insert into monthly_prices as m (product_id, month, kind, ads, median, p25, p75, avg_price, min_price, max_price)
  select l.product_id,
         date_trunc('month', coalesce(l.posted_at, l.first_seen_at) at time zone 'Asia/Colombo')::date,
         case when l.is_defective or l.is_locked then 'damaged' else 'working' end,
         count(*),
         round(percentile_cont(0.5) within group (order by l.price_lkr)),
         round(percentile_cont(0.25) within group (order by l.price_lkr)),
         round(percentile_cont(0.75) within group (order by l.price_lkr)),
         round(avg(l.price_lkr)), min(l.price_lkr), max(l.price_lkr)
  from listings l
  where l.product_id is not null and l.price_lkr > 0 and not l.is_replica and not l.is_not_phone
  group by 1, 2, 3
  on conflict (product_id, month, kind) do update set
    ads = excluded.ads, median = excluded.median, p25 = excluded.p25, p75 = excluded.p75,
    avg_price = excluded.avg_price, min_price = excluded.min_price, max_price = excluded.max_price,
    computed_at = now()
  where excluded.ads >= m.ads
    and (m.ads, m.median, m.p25, m.p75, m.avg_price, m.min_price, m.max_price)
        is distinct from (excluded.ads, excluded.median, excluded.p25, excluded.p75, excluded.avg_price,
                          excluded.min_price, excluded.max_price);
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.rollup_monthly_prices() from public, anon, authenticated;

select public.rollup_monthly_prices();
