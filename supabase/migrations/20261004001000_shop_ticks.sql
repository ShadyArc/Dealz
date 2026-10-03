-- More throughput without more load on any one shop: up to 3 shops every 2 minutes, and a shop
-- being read is locked for 3 minutes so two ticks never read the same shop at once.
alter table public.shops add column busy_until timestamptz;

create or replace function public.shop_next() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s shops;
begin
  select * into s from shops x
  where x.enabled and coalesce(x.busy_until < now(), true) and shop_due_at(x) <= now()
  order by shop_due_at(x)
  limit 1
  for update skip locked;
  if not found then return null; end if;
  update shops set busy_until = now() + interval '3 minutes',
    cursor = case when feed <> 'pages' and cursor is null then case when feed = 'woo' then 'simple:1' else 'shopify:1' end else cursor end,
    run_started_at = case when feed <> 'pages' and cursor is null then now() else run_started_at end,
    last_error = case when feed <> 'pages' and cursor is null then null else last_error end
  where id = s.id returning * into s;
  return to_jsonb(s) || jsonb_build_object('sitemap_due', s.feed = 'pages' and coalesce(s.sitemap_read_at < now() - interval '20 hours', true));
end $$;

select cron.unschedule('shop-prices');
-- up to 3 shops at a time (each tick picks a different, unlocked shop)
select cron.schedule('shop-prices', '*/2 * * * *', $$
  select public.shop_invoke() from generate_series(1, least(3, (
    select count(*)::int from public.shops s where coalesce(s.busy_until < now(), true) and public.shop_due_at(s) <= now())));
$$);
