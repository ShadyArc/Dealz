-- Shops tab: brand-new prices read from shop websites (Edge Function shop-prices), compared
-- across shops. Each shop is read about once a day, a few pages per run, politely.
-- Only shop business details are stored (name, website, phone); nothing personal.

create table public.shops (
  id text primary key,
  name text not null,
  website text not null,
  feed text not null check (feed in ('woo', 'shopify')),
  phone text,                 -- as the shop lists it, e.g. 0777489289
  whatsapp text,              -- international digits for wa.me, e.g. 94777489289
  enabled boolean not null default true,
  cursor text,                -- read in progress: 'simple:3', 'variation:1', 'shopify:2'
  run_started_at timestamptz,
  last_read_at timestamptz,
  last_error text,
  item_count int not null default 0,
  compared_count int not null default 0
);

create table public.shop_items (
  shop_id text not null references public.shops (id),
  ext_id text not null,
  name text not null,
  attrs text,
  url text not null,
  image text,
  price_lkr int not null,
  in_stock boolean not null,
  category text,
  brand text,
  title text,
  storage_gb int,
  note text,
  key text,                   -- matching key; null = not compared
  first_seen_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  price_changed_at timestamptz not null default now(),
  primary key (shop_id, ext_id)
);
create index shop_items_key_idx on public.shop_items (key) where key is not null;

-- A row only when a price or stock state changes.
create table public.shop_price_history (
  shop_id text not null,
  ext_id text not null,
  price_lkr int not null,
  in_stock boolean not null,
  at timestamptz not null default now()
);
create index shop_price_history_idx on public.shop_price_history (shop_id, ext_id, at);

create function public.shop_items_history() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if new.price_lkr is not distinct from old.price_lkr and new.in_stock is not distinct from old.in_stock then
      return new;
    end if;
    new.price_changed_at := now();
  end if;
  insert into shop_price_history (shop_id, ext_id, price_lkr, in_stock) values (new.shop_id, new.ext_id, new.price_lkr, new.in_stock);
  return new;
end $$;
create trigger shop_items_history before insert or update on public.shop_items
  for each row execute function public.shop_items_history();

alter table public.shops enable row level security;
alter table public.shop_items enable row level security;
alter table public.shop_price_history enable row level security;
create policy "read shops" on public.shops for select using (true);
create policy "read shop items" on public.shop_items for select using (true);
create policy "read shop price history" on public.shop_price_history for select using (true);

-- Each shop's best offer per product (cheapest in stock; out of stock only if nothing is).
-- Items not seen for 3 days (removed from the shop's site) are left out.
create view public.shop_offers with (security_invoker = true) as
select distinct on (i.key, i.shop_id)
  i.key, i.shop_id, s.name as shop_name, s.website, s.phone, s.whatsapp,
  i.price_lkr, i.in_stock, i.url, i.note, i.title, i.category, i.brand, i.storage_gb, i.image,
  i.price_changed_at, i.seen_at
from public.shop_items i
join public.shops s on s.id = i.shop_id and s.enabled
where i.key is not null and i.seen_at > now() - interval '3 days'
order by i.key, i.shop_id, i.in_stock desc, i.price_lkr;

-- One row per product: cheapest in-stock price and how many shops have it.
create view public.shop_catalog with (security_invoker = true) as
select
  key,
  min(category) as category,
  min(brand) as brand,
  (array_agg(title order by in_stock desc, price_lkr))[1] as title,
  (array_agg(image order by (image is null), in_stock desc, price_lkr))[1] as image,
  max(storage_gb) as storage_gb,
  min(price_lkr) filter (where in_stock) as min_price,
  max(price_lkr) filter (where in_stock) as max_price,
  (array_agg(shop_name order by price_lkr) filter (where in_stock))[1] as cheapest_shop,
  (count(*) filter (where in_stock))::int as shops_in_stock,
  count(*)::int as shops
from public.shop_offers
group by key;

grant select on public.shop_offers, public.shop_catalog to anon, authenticated;

-- ---- reading (service role only) ---------------------------------------------------------

-- The shop to read next: one already in progress, else the one read longest ago (once a day).
create function public.shop_next() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s shops;
begin
  select * into s from shops
  where enabled and (cursor is not null or last_read_at is null or last_read_at < now() - interval '20 hours')
  order by (cursor is null), last_read_at nulls first
  limit 1
  for update skip locked;
  if not found then return null; end if;
  if s.cursor is null then
    update shops set cursor = case when feed = 'woo' then 'simple:1' else 'shopify:1' end, run_started_at = now(), last_error = null
    where id = s.id returning * into s;
  end if;
  return to_jsonb(s);
end $$;

-- Store one page of items and move the cursor; p_cursor null = read finished.
create function public.shop_ingest(p_shop text, p_rows jsonb, p_cursor text, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_started timestamptz;
begin
  insert into shop_items (shop_id, ext_id, name, attrs, url, image, price_lkr, in_stock, category, brand, title, storage_gb, note, key, seen_at)
  select p_shop, r.ext_id, r.name, r.attrs, r.url, r.image, r.price_lkr, r.in_stock, r.category, r.brand, r.title, r.storage_gb, r.note, r.key, now()
  from jsonb_to_recordset(coalesce(p_rows, '[]')) as r(ext_id text, name text, attrs text, url text, image text, price_lkr int, in_stock boolean,
    category text, brand text, title text, storage_gb int, note text, key text)
  on conflict (shop_id, ext_id) do update set
    name = excluded.name, attrs = excluded.attrs, url = excluded.url, image = excluded.image, price_lkr = excluded.price_lkr,
    in_stock = excluded.in_stock, category = excluded.category, brand = excluded.brand, title = excluded.title,
    storage_gb = excluded.storage_gb, note = excluded.note, key = excluded.key, seen_at = now();

  if p_error is not null then
    -- try again in about 4 hours
    update shops set cursor = null, run_started_at = null, last_error = left(p_error, 500),
      last_read_at = now() - interval '16 hours' where id = p_shop;
  elsif p_cursor is not null then
    update shops set cursor = p_cursor where id = p_shop;
  else
    select run_started_at into v_started from shops where id = p_shop;
    -- gone from the shop's site this read: no longer in stock
    update shop_items set in_stock = false where shop_id = p_shop and in_stock and seen_at < v_started;
    update shops set cursor = null, run_started_at = null, last_read_at = now(), last_error = null,
      item_count = (select count(*) from shop_items where shop_id = p_shop and seen_at >= v_started),
      compared_count = (select count(*) from shop_items where shop_id = p_shop and seen_at >= v_started and key is not null)
    where id = p_shop;
  end if;
end $$;

create function public.shop_invoke() returns bigint
language sql security definer set search_path = public, vault, net as $$
  select net.http_post(
    url := 'https://erhrfqcbgjjepxiuupdj.supabase.co/functions/v1/shop-prices',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-crawl-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'crawl_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000);
$$;

do $$
declare f text;
begin
  foreach f in array array['shop_next()', 'shop_ingest(text, jsonb, text, text)', 'shop_invoke()', 'shop_items_history()']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- Every 5 minutes, while some shop is due or mid-read.
select cron.schedule('shop-prices', '3-58/5 * * * *', $$
  select public.shop_invoke() where exists (
    select 1 from public.shops where enabled
      and (cursor is not null or last_read_at is null or last_read_at < now() - interval '20 hours'));
$$);

-- Shops whose sites allow reading their product feed (robots.txt checked on every read).
insert into public.shops (id, name, website, feed, phone, whatsapp) values
  ('celltronics', 'Celltronics', 'https://celltronics.lk', 'woo', '0777489289', null),
  ('simplytek', 'SimplyTek', 'https://www.simplytek.lk', 'shopify', '0726729729', '94726729729'),
  ('doctormobile', 'Doctor Mobile', 'https://www.doctormobile.lk', 'woo', '0770789789', null),
  ('geniusmobile', 'Genius Mobile', 'https://www.geniusmobile.lk', 'woo', '0777311577', null),
  ('dialcom', 'Dialcom', 'https://dialcom.lk', 'woo', '0777174377', null),
  ('futureworld', 'Future World', 'https://futureworld.com.lk', 'woo', '0112577697', null),
  ('applemall', 'Apple Mall', 'https://www.applemall.lk', 'woo', '0777774514', '94777774514'),
  ('idealz', 'iDealz', 'https://idealz.lk', 'woo', '0777243243', '94777243243'),
  ('francium', 'Francium', 'https://www.francium.lk', 'shopify', '0771757655', '94771757655'),
  ('istore', 'iStore', 'https://appleistore.lk', 'woo', '0778383555', '94778383555'),
  ('iplanet', 'iPlanet', 'https://appleiplanet.com', 'woo', '0776662323', '94776662323');
