-- Shops without a readable product feed (feed = 'pages'): their product pages are found through
-- the sitemap and re-checked on a schedule that depends on how much the page matters:
--   daily   pages with a product people watch, one that several shops sell, or a phone
--   weekly  other product pages
--   monthly pages that turned out not to be products (blog posts, categories)
-- A page is checked sooner when the sitemap says it changed. Each shop has a daily page limit.

-- (feed check widened to allow 'pages': shops_feed_check = feed in ('woo', 'shopify', 'pages'))

alter table public.shops
  add column sitemap text,                       -- sitemap or sitemap index URL ('pages' shops)
  add column sitemap_read_at timestamptz,
  add column page_budget int not null default 500;

alter table public.shop_items add column page_url text;

create table public.shop_pages (
  shop_id text not null references public.shops (id),
  url text not null,
  lastmod text,                 -- what the sitemap says now
  checked_lastmod text,         -- what it said when the page was last read
  last_modified text,           -- the server's Last-Modified, for "not modified" checks
  next_check_at timestamptz not null default now(),
  last_checked_at timestamptz,
  items int not null default 0,
  fails int not null default 0,
  in_sitemap boolean not null default true,
  primary key (shop_id, url)
);
create index shop_pages_due_idx on public.shop_pages (shop_id, next_check_at) where in_sitemap;
create index shop_items_page_idx on public.shop_items (shop_id, page_url) where page_url is not null;
alter table public.shop_pages enable row level security;  -- no policies: service role only

-- Items of weekly-checked pages stay listed between checks (9 days instead of 3).
create or replace view public.shop_offers with (security_invoker = true) as
select key, shop_id, shop_name, website, phone, whatsapp, price_lkr, in_stock, url, note, title, category, brand, storage_gb, image,
  price_changed_at, seen_at
from (
  select o.*, max(o.price_lkr) filter (where o.in_stock) over (partition by o.key) as top
  from (
    select distinct on (i.key, i.shop_id)
      i.key, i.shop_id, s.name as shop_name, s.website, s.phone, s.whatsapp,
      i.price_lkr, i.in_stock, i.url, i.note, i.title, i.category, i.brand, i.storage_gb, i.image,
      i.price_changed_at, i.seen_at
    from public.shop_items i
    join public.shops s on s.id = i.shop_id and s.enabled
    where i.key is not null
      and i.seen_at > now() - case when s.feed = 'pages' then interval '9 days' else interval '3 days' end
    order by i.key, i.shop_id, i.in_stock desc, i.price_lkr
  ) o
) x
where not (in_stock and price_lkr < 0.45 * top);

-- Shared upsert for feed pages and product pages.
create function public.shop_upsert_items(p_shop text, p_rows jsonb, p_page text default null) returns void
language sql security definer set search_path = public as $$
  insert into shop_items (shop_id, ext_id, name, attrs, url, image, price_lkr, in_stock, category, brand, title, storage_gb, note, key, page_url, seen_at)
  select p_shop, r.ext_id, r.name, r.attrs, r.url, r.image, r.price_lkr, r.in_stock, r.category, r.brand, r.title, r.storage_gb, r.note, r.key, p_page, now()
  from jsonb_to_recordset(coalesce(p_rows, '[]')) as r(ext_id text, name text, attrs text, url text, image text, price_lkr int, in_stock boolean,
    category text, brand text, title text, storage_gb int, note text, key text)
  on conflict (shop_id, ext_id) do update set
    name = excluded.name, attrs = excluded.attrs, url = excluded.url, image = excluded.image, price_lkr = excluded.price_lkr,
    in_stock = excluded.in_stock, category = excluded.category, brand = excluded.brand, title = excluded.title,
    storage_gb = excluded.storage_gb, note = excluded.note, key = excluded.key,
    page_url = coalesce(excluded.page_url, shop_items.page_url), seen_at = now();
$$;

-- When a shop is next due: feed shops a day after their last full read (or now, mid-read);
-- page shops when the sitemap is a day old or a page is due within today's page limit.
create function public.shop_due_at(s shops) returns timestamptz
language sql stable set search_path = public as $$
  select case
    when not s.enabled then 'infinity'::timestamptz
    when s.feed <> 'pages' then
      case when s.cursor is not null then '-infinity'::timestamptz else coalesce(s.last_read_at + interval '20 hours', '-infinity') end
    else least(
      coalesce(s.sitemap_read_at + interval '20 hours', '-infinity'),
      case when (select count(*) from shop_pages p where p.shop_id = s.id and p.last_checked_at > now() - interval '1 day') < s.page_budget
           then (select min(next_check_at) from shop_pages p where p.shop_id = s.id and p.in_sitemap)
           else 'infinity'::timestamptz end)
  end;
$$;

create or replace function public.shop_next() returns jsonb
language plpgsql security definer set search_path = public as $$
declare s shops;
begin
  select * into s from shops x
  where x.enabled and shop_due_at(x) <= now()
  order by shop_due_at(x)
  limit 1
  for update skip locked;
  if not found then return null; end if;
  if s.feed <> 'pages' and s.cursor is null then
    update shops set cursor = case when feed = 'woo' then 'simple:1' else 'shopify:1' end, run_started_at = now(), last_error = null
    where id = s.id returning * into s;
  end if;
  return to_jsonb(s) || jsonb_build_object('sitemap_due', s.feed = 'pages' and coalesce(s.sitemap_read_at < now() - interval '20 hours', true));
end $$;

-- Feed reads use the shared upsert.
create or replace function public.shop_ingest(p_shop text, p_rows jsonb, p_cursor text, p_error text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_started timestamptz;
begin
  perform shop_upsert_items(p_shop, p_rows);
  if p_error is not null then
    update shops set cursor = null, run_started_at = null, last_error = left(p_error, 500),
      last_read_at = now() - interval '16 hours' where id = p_shop;
  elsif p_cursor is not null then
    update shops set cursor = p_cursor where id = p_shop;
  else
    select run_started_at into v_started from shops where id = p_shop;
    update shop_items set in_stock = false where shop_id = p_shop and in_stock and seen_at < v_started;
    update shops set cursor = null, run_started_at = null, last_read_at = now(), last_error = null,
      item_count = (select count(*) from shop_items where shop_id = p_shop and seen_at >= v_started),
      compared_count = (select count(*) from shop_items where shop_id = p_shop and seen_at >= v_started and key is not null)
    where id = p_shop;
  end if;
end $$;

-- The sitemap's page list: new pages are due now; a page whose last-changed date moved is due now;
-- pages that left the sitemap are gone (their items out of stock).
create function public.shop_pages_sync(p_shop text, p_urls jsonb, p_error text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n_new int; n_changed int; n_gone int;
begin
  if p_error is not null then
    update shops set sitemap_read_at = now() - interval '16 hours', last_error = left(p_error, 500) where id = p_shop;
    return jsonb_build_object('error', p_error);
  end if;
  insert into shop_pages (shop_id, url, lastmod)
  select distinct on (r.loc) p_shop, r.loc, r.lastmod from jsonb_to_recordset(p_urls) as r(loc text, lastmod text)
  on conflict (shop_id, url) do nothing;
  get diagnostics n_new = row_count;
  update shop_pages p set lastmod = m.lastmod, in_sitemap = true,
    next_check_at = case when m.lastmod is not null and m.lastmod is distinct from p.checked_lastmod then least(p.next_check_at, now()) else p.next_check_at end
  from (select distinct on (r.loc) r.loc, r.lastmod from jsonb_to_recordset(p_urls) as r(loc text, lastmod text)) m
  where p.shop_id = p_shop and p.url = m.loc and (p.lastmod is distinct from m.lastmod or not p.in_sitemap);
  get diagnostics n_changed = row_count;
  update shop_pages set in_sitemap = false
  where shop_id = p_shop and in_sitemap and url not in (select r.loc from jsonb_to_recordset(p_urls) as r(loc text));
  get diagnostics n_gone = row_count;
  update shop_items i set in_stock = false from shop_pages p
  where p.shop_id = p_shop and not p.in_sitemap and i.shop_id = p_shop and i.page_url = p.url and i.in_stock;
  update shops set sitemap_read_at = now(), last_read_at = now(), last_error = null,
    item_count = (select count(*) from shop_items where shop_id = p_shop and seen_at > now() - interval '9 days'),
    compared_count = (select count(*) from shop_items where shop_id = p_shop and seen_at > now() - interval '9 days' and key is not null)
  where id = p_shop;
  return jsonb_build_object('pages', jsonb_array_length(p_urls), 'new', n_new, 'changed', n_changed, 'gone', n_gone);
end $$;

-- Pages to read now, most overdue first, within today's limit.
create function public.shop_pages_due(p_shop text, p_limit int) returns table (url text, last_modified text)
language sql security definer set search_path = public as $$
  select p.url, p.last_modified from shop_pages p
  where p.shop_id = p_shop and p.in_sitemap and p.next_check_at <= now()
  order by p.next_check_at
  limit greatest(0, least(p_limit, (select s.page_budget from shops s where s.id = p_shop)
    - (select count(*)::int from shop_pages c where c.shop_id = p_shop and c.last_checked_at > now() - interval '1 day')));
$$;

-- One page read: p_status 200 (items in p_rows), 304 (not modified), 404/410 (gone), else an error.
create function public.shop_page_done(p_shop text, p_url text, p_status int, p_rows jsonb default '[]', p_last_modified text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_items int;
  v_important boolean;
  v_next interval;
begin
  if p_status = 200 then
    perform shop_upsert_items(p_shop, p_rows, p_url);
    -- variants no longer on the page
    update shop_items set in_stock = false where shop_id = p_shop and page_url = p_url and in_stock
      and ext_id not in (select r ->> 'ext_id' from jsonb_array_elements(coalesce(p_rows, '[]')) r);
  elsif p_status = 304 then
    update shop_items set seen_at = now() where shop_id = p_shop and page_url = p_url;
  elsif p_status in (404, 410) then
    update shop_items set in_stock = false where shop_id = p_shop and page_url = p_url and in_stock;
    update shop_pages set in_sitemap = false, last_checked_at = now() where shop_id = p_shop and url = p_url;
    return;
  else
    update shop_pages set fails = fails + 1, last_checked_at = now(),
      next_check_at = now() + least(interval '6 hours' * (fails + 1), interval '3 days')
    where shop_id = p_shop and url = p_url;
    return;
  end if;

  select count(*), coalesce(bool_or(i.category = 'phone'
      or exists (select 1 from shop_watches w where w.key = i.key)
      or exists (select 1 from shop_catalog c where c.key = i.key and c.shops > 1)), false)
  into v_items, v_important
  from shop_items i where i.shop_id = p_shop and i.page_url = p_url and i.seen_at > now() - interval '1 minute';
  v_next := case when v_items = 0 and p_status = 200 then interval '30 days'
                 when v_important then interval '1 day'
                 else interval '7 days' end;
  update shop_pages set
    items = case when p_status = 200 then v_items else items end,
    fails = 0, last_checked_at = now(), checked_lastmod = lastmod,
    last_modified = coalesce(p_last_modified, last_modified),
    -- spread re-checks over a couple of hours so a shop's pages don't all fall due at once
    next_check_at = now() + v_next + random() * interval '2 hours'
  where shop_id = p_shop and url = p_url;
end $$;

do $$
declare f text;
begin
  foreach f in array array['shop_upsert_items(text, jsonb, text)', 'shop_pages_sync(text, jsonb, text)',
    'shop_pages_due(text, int)', 'shop_page_done(text, text, int, jsonb, text)', 'shop_next()', 'shop_ingest(text, jsonb, text, text)']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- Ticks now also serve page shops; run whenever any shop is due.
select cron.unschedule('shop-prices');
select cron.schedule('shop-prices', '3-58/5 * * * *', $$
  select public.shop_invoke() where exists (select 1 from public.shops s where public.shop_due_at(s) <= now());
$$);

-- Shops read through their product pages (their feeds are closed; product pages are allowed).
insert into public.shops (id, name, website, feed, phone, whatsapp, sitemap) values
  ('xmobile', 'X-Mobile', 'https://xmobile.lk', 'pages', '0777267436', '94777929742', 'https://xmobile.lk/sitemap_index.xml'),
  ('buyzone', 'BuyZone', 'https://www.buyzone.lk', 'pages', '0722300300', '94722300300', 'https://www.buyzone.lk/sitemap_index.xml'),
  ('ispot', 'iSpot', 'https://ispot.lk', 'pages', '0716566555', null, 'https://ispot.lk/sitemap.xml'),
  ('luxuryx', 'Luxury X', 'https://www.luxuryx.lk', 'pages', '0770152696', null, 'https://www.luxuryx.lk/sitemap.xml')
on conflict (id) do nothing;
