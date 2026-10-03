-- Matching that scales with more shops:
--   1. rules (shops.ts) give the first key;
--   2. Gemini identifies each distinct product name once (shop-match function); for non-phone
--      devices its key wins, because naming varies most there; phones keep the ikman-list key;
--   3. an admin can split an offer off a product ("not this product") or merge two products.
-- The effective key is computed in shop_offers, so every screen and alert uses it.

alter table public.shop_items add column ai_key text, add column ai_title text;  -- ai_key '' = AI says not a device

-- What the AI sees for a name: the name plus the options that change the product (not colour).
create function public.shop_ai_input(p_name text, p_attrs text) returns text
language sql immutable as $$
  select lower(trim(p_name)) || ' | ' || coalesce((
    select string_agg(lower(trim(part)), ', ' order by lower(trim(part)))
    from regexp_split_to_table(coalesce(p_attrs, ''), ',') part
    where part ~* '(memory|storage|capacity|rom|ram|size|edition|variant|model|connect|network|type|bundle)'), '');
$$;
create index shop_items_ai_input_idx on public.shop_items (md5(public.shop_ai_input(name, attrs)));

create table public.shop_ai_names (
  hash text primary key,       -- md5(shop_ai_input(name, attrs))
  input text not null,
  result jsonb not null,
  ai_key text not null,        -- '' when not a device / not identifiable
  ai_title text,
  checked_at timestamptz not null default now()
);
alter table public.shop_ai_names enable row level security;  -- service role only

create table public.shop_item_overrides (
  shop_id text not null,
  ext_id text not null,
  key text,                    -- null = this offer isn't the product it was matched to
  created_by uuid,
  created_at timestamptz not null default now(),
  primary key (shop_id, ext_id)
);
create table public.shop_key_aliases (
  from_key text primary key,
  to_key text not null,
  created_by uuid,
  created_at timestamptz not null default now()
);
alter table public.shop_item_overrides enable row level security;
alter table public.shop_key_aliases enable row level security;
create policy "read overrides" on public.shop_item_overrides for select using (true);
create policy "read aliases" on public.shop_key_aliases for select using (true);

-- Effective key and title of a shop item.
create view public.shop_items_matched with (security_invoker = true) as
select i.*, coalesce(a.to_key, m.k) as match_key, m.t as match_title
from public.shop_items i
left join public.shop_item_overrides o on o.shop_id = i.shop_id and o.ext_id = i.ext_id
cross join lateral (
  select
    case
      when o.shop_id is not null then o.key
      when i.ai_key is null then i.key
      when i.category = 'phone' and i.key is not null then i.key
      when i.ai_key = '' then null
      else i.ai_key
    end as k,
    case
      when o.shop_id is not null or i.ai_key is null or i.ai_key = '' or (i.category = 'phone' and i.key is not null) then i.title
      else coalesce(i.ai_title, i.title)
    end as t
) m
left join public.shop_key_aliases a on a.from_key = m.k;

create or replace view public.shop_offers with (security_invoker = true) as
select key, shop_id, shop_name, website, phone, whatsapp, price_lkr, in_stock, url, note, title, category, brand, storage_gb, image,
  price_changed_at, seen_at, ext_id
from (
  select o.*, max(o.price_lkr) filter (where o.in_stock) over (partition by o.key) as top
  from (
    select distinct on (i.match_key, i.shop_id)
      i.match_key as key, i.shop_id, s.name as shop_name, s.website, s.phone, s.whatsapp,
      i.price_lkr, i.in_stock, i.url, i.note, i.match_title as title, i.category, i.brand, i.storage_gb, i.image,
      i.price_changed_at, i.seen_at, i.ext_id
    from public.shop_items_matched i
    join public.shops s on s.id = i.shop_id and s.enabled
    where i.match_key is not null
      and i.seen_at > now() - case when s.feed = 'pages' then interval '9 days' else interval '3 days' end
    order by i.match_key, i.shop_id, i.in_stock desc, i.price_lkr
  ) o
) x
where not (in_stock and price_lkr < 0.45 * top);

-- Names waiting for the AI: devices (by the rules) without an answer yet; phones only when the
-- rules couldn't place them. In-stock and phones/tablets first.
create function public.shop_ai_next(p_limit int) returns table (hash text, name text, attrs text)
language sql security definer set search_path = public as $$
  select h, min(i.name), min(i.attrs)
  from (select md5(shop_ai_input(i.name, i.attrs)) as h, i.* from shop_items i) i
  where i.category is not null and (i.category <> 'phone' or i.key is null)
    and i.seen_at > now() - interval '9 days'
    and not exists (select 1 from shop_ai_names n where n.hash = i.h)
  group by h
  order by bool_or(i.in_stock) desc, min(case i.category when 'phone' then 0 when 'tablet' then 1 else 2 end), count(*) desc
  limit p_limit;
$$;

-- Store AI answers and apply them to every item with that name.
create function public.shop_ai_apply(p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into shop_ai_names (hash, input, result, ai_key, ai_title)
  select r.hash, r.input, r.result, coalesce(r.ai_key, ''), r.ai_title
  from jsonb_to_recordset(p_rows) as r(hash text, input text, result jsonb, ai_key text, ai_title text)
  on conflict (hash) do update set result = excluded.result, ai_key = excluded.ai_key, ai_title = excluded.ai_title, checked_at = now();
  update shop_items i set ai_key = n2.ai_key, ai_title = n2.ai_title
  from shop_ai_names n2
  where md5(shop_ai_input(i.name, i.attrs)) = n2.hash and n2.hash in (select r ->> 'hash' from jsonb_array_elements(p_rows) r);
  get diagnostics n = row_count;
  return n;
end $$;

-- Items read again keep their AI answer (names rarely change).
create or replace function public.shop_upsert_items(p_shop text, p_rows jsonb, p_page text default null) returns void
language sql security definer set search_path = public as $$
  insert into shop_items (shop_id, ext_id, name, attrs, url, image, price_lkr, in_stock, category, brand, title, storage_gb, note, key, page_url, seen_at, ai_key, ai_title)
  select p_shop, r.ext_id, r.name, r.attrs, r.url, r.image, r.price_lkr, r.in_stock, r.category, r.brand, r.title, r.storage_gb, r.note, r.key, p_page, now(),
    n.ai_key, n.ai_title
  from jsonb_to_recordset(coalesce(p_rows, '[]')) as r(ext_id text, name text, attrs text, url text, image text, price_lkr int, in_stock boolean,
    category text, brand text, title text, storage_gb int, note text, key text)
  left join shop_ai_names n on n.hash = md5(shop_ai_input(r.name, r.attrs))
  on conflict (shop_id, ext_id) do update set
    name = excluded.name, attrs = excluded.attrs, url = excluded.url, image = excluded.image, price_lkr = excluded.price_lkr,
    in_stock = excluded.in_stock, category = excluded.category, brand = excluded.brand, title = excluded.title,
    storage_gb = excluded.storage_gb, note = excluded.note, key = excluded.key,
    page_url = coalesce(excluded.page_url, shop_items.page_url), seen_at = now(),
    ai_key = excluded.ai_key, ai_title = excluded.ai_title;
$$;

-- AI calls share the daily Gemini cap with the ad check, keeping a reserve for new ads.
create function public.shop_ai_budget() returns int
language sql stable security definer set search_path = public as $$
  select greatest(0, (select llm_daily_cap from app_settings where id = 1) - 30
    - (select count(*)::int from llm_calls where at > date_trunc('day', now())));
$$;

-- ---- admin: fix matches by hand ---------------------------------------------------------------

-- This shop's offer is not the product it was matched to.
create function public.shop_admin_split(p_shop text, p_ext text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'admins only'; end if;
  insert into shop_item_overrides (shop_id, ext_id, key, created_by) values (p_shop, p_ext, null, auth.uid())
  on conflict (shop_id, ext_id) do update set key = null, created_by = auth.uid(), created_at = now();
end $$;

-- Two products are the same: everything under p_from shows under p_into (watches move too).
create function public.shop_admin_merge(p_from text, p_into text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'admins only'; end if;
  if p_from = p_into then return; end if;
  insert into shop_key_aliases (from_key, to_key, created_by) values (p_from, p_into, auth.uid())
  on conflict (from_key) do update set to_key = excluded.to_key, created_by = auth.uid(), created_at = now();
  update shop_key_aliases set to_key = p_into where to_key = p_from;   -- keep chains one step long
  update shop_watches w set key = p_into where w.key = p_from
    and not exists (select 1 from shop_watches x where x.user_id = w.user_id and x.key = p_into);
end $$;

-- Products worth a look: big price gaps between shops usually mean two products got mixed.
create view public.shop_review with (security_invoker = true) as
select c.*, round(100.0 * (c.max_price - c.min_price) / nullif(c.min_price, 0)) as gap_pct
from public.shop_catalog c
where c.shops_in_stock > 1 and c.max_price > c.min_price * 1.5;

do $$
declare f text;
begin
  foreach f in array array['shop_ai_next(int)', 'shop_ai_apply(jsonb)', 'shop_ai_budget()', 'shop_upsert_items(text, jsonb, text)']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['shop_admin_split(text, text)', 'shop_admin_merge(text, text)']
  loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
grant select on public.shop_items_matched, public.shop_review to anon, authenticated;

create function public.shop_match_invoke() returns bigint
language sql security definer set search_path = public, vault, net as $$
  select net.http_post(
    url := 'https://erhrfqcbgjjepxiuupdj.supabase.co/functions/v1/shop-match',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-crawl-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'crawl_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000);
$$;
revoke all on function public.shop_match_invoke() from public, anon, authenticated;

-- Every 10 minutes while there are names waiting and AI requests left today.
select cron.schedule('shop-match', '7-59/10 * * * *', $$
  select public.shop_match_invoke() where public.shop_ai_budget() > 0 and exists (select 1 from public.shop_ai_next(1));
$$);
