-- Alerts when a shop product a user watches gets cheaper (Shops tab).
-- An alert goes out when the cheapest in-stock price reaches a new low since the user started
-- watching (or since the last alert), optionally only at or below a target price; and when a
-- watched product that was out of stock everywhere comes back.

create table public.shop_watches (
  user_id uuid not null references auth.users (id),
  key text not null,
  target_price int,           -- alert only at or below this; null = any new low
  base_price int,             -- lowest price seen so far (null = out of stock when watched)
  created_at timestamptz not null default now(),
  last_alert_at timestamptz,
  primary key (user_id, key)
);
alter table public.shop_watches enable row level security;
create policy "own watches" on public.shop_watches for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Start (or update) a watch at today's cheapest price.
create function public.watch_product(p_key text, p_target int default null) returns void
language sql security definer set search_path = public as $$
  insert into shop_watches (user_id, key, target_price, base_price)
  select auth.uid(), p_key, p_target, (select min_price from shop_catalog where key = p_key)
  where auth.uid() is not null
  on conflict (user_id, key) do update set target_price = excluded.target_price, base_price = excluded.base_price;
$$;
revoke all on function public.watch_product(text, int) from public, anon;
grant execute on function public.watch_product(text, int) to authenticated;

create function public.notify_shop_watches() returns int
language plpgsql security definer set search_path = public as $$
declare
  w record;
  msgs jsonb := '[]';
  devs uuid[] := '{}';
  n int := 0;
begin
  for w in
    select sw.user_id, sw.key, sw.base_price, c.title, c.min_price, c.cheapest_shop
    from shop_watches sw
    join shop_catalog c on c.key = sw.key
    where c.min_price is not null
      and (sw.base_price is null or c.min_price < sw.base_price)
      and (sw.target_price is null or c.min_price <= sw.target_price)
  loop
    select msgs || coalesce(jsonb_agg(jsonb_build_object(
             'to', d.expo_push_token,
             'title', case when w.base_price is null then 'Back in stock · ' || push_rs(w.min_price)
                           else 'Price drop: ' || push_rs(w.base_price) || ' → ' || push_rs(w.min_price) end,
             'body', left(w.title, 80) || ' · at ' || w.cheapest_shop,
             'data', jsonb_build_object('shopKey', w.key),
             'channelId', 'deals', 'sound', 'default', 'priority', 'high')), '[]'),
           devs || coalesce(array_agg(d.id), '{}')
    into msgs, devs
    from devices d
    where d.user_id = w.user_id and d.disabled_at is null;
    update shop_watches set base_price = w.min_price, last_alert_at = now() where user_id = w.user_id and key = w.key;
    n := n + 1;
  end loop;
  -- Expo takes up to 100 messages per request
  while jsonb_array_length(msgs) > 0 loop
    perform push_send(
      (select jsonb_agg(m) from (select m from jsonb_array_elements(msgs) with ordinality as t(m, i) where i <= 100) x),
      devs[1:100]);
    msgs := coalesce((select jsonb_agg(m) from (select m from jsonb_array_elements(msgs) with ordinality as t(m, i) where i > 100) x), '[]');
    devs := devs[101:];
  end loop;
  return n;
end $$;
revoke all on function public.notify_shop_watches() from public, anon, authenticated;
grant execute on function public.notify_shop_watches() to service_role;

-- Shops are read through the day; check watches twice an hour.
select cron.schedule('notify-shop-watches', '17,47 * * * *', $$ select public.notify_shop_watches(); $$);
