-- Shop relay: shops whose sites block requests from Supabase's servers are read by a relay on
-- Deno Deploy (relay/main.ts) through the shop-relay function. shops.via says which reader
-- reads a shop; everything else (matching, storing, schedule) is shared.

alter table public.shops add column via text not null default 'supabase' check (via in ('supabase', 'relay'));

create function public.shop_take(p_via text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s shops;
begin
  select * into s from shops x
  where x.enabled and x.via = p_via and coalesce(x.busy_until < now(), true) and shop_due_at(x) <= now()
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
revoke all on function public.shop_take(text) from public, anon, authenticated;
grant execute on function public.shop_take(text) to service_role;

-- the Supabase reader's pick (shop-prices calls this): its own shops only
create or replace function public.shop_next() returns jsonb
language sql security definer set search_path = public as $$ select shop_take('supabase') $$;

-- the Supabase reader only wakes for its own shops
select cron.unschedule('shop-prices');
select cron.schedule('shop-prices', '*/2 * * * *', $$
  select public.shop_invoke() from generate_series(1, least(3, (
    select count(*)::int from public.shops s
    where s.via = 'supabase' and coalesce(s.busy_until < now(), true) and public.shop_due_at(s) <= now())));
$$);

-- Back on, read through the relay with their product feed.
update public.shops
set via = 'relay', feed = 'shopify', enabled = true, cursor = null, busy_until = null, last_error = null, last_read_at = null
where id in ('francium', 'simplytek', 'techsparrow');
