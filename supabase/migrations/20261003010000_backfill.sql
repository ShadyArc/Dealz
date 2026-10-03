-- M1: backfill machinery. The `crawl` Edge Function does ~45 s of polite crawling per
-- pg_cron tick; all queue state lives here so a tick can die at any point and the next
-- one carries on.
-- Every function below is service_role only (the Edge Function); anon can't call them.

-- ikman brand -> model taxonomy (filled from brand pages during backfill)
create table public.model_taxonomy (
  brand text not null,
  brand_label text not null,
  ikman_key text not null,        -- ikman's model key, e.g. 'apple-iphone-13-pro' or 'iphone-17'
  model text not null,            -- canonical key, brand prefix stripped
  model_label text not null,
  ad_count int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (brand, ikman_key)
);

-- Manual model aliases: (brand, model key as identified) -> canonical model key.
-- Used for title-derived keys ("Other model" ads) that mean a known model.
create table public.model_aliases (
  brand text not null,
  alias text not null,
  model text not null,
  created_at timestamptz not null default now(),
  primary key (brand, alias)
);

alter table public.model_taxonomy enable row level security;
alter table public.model_aliases enable row level security;
create policy "read taxonomy" on public.model_taxonomy for select to anon, authenticated using (true);
create policy "read aliases" on public.model_aliases for select to anon, authenticated using (true);

alter table public.scrape_runs add column status text not null default 'done'
  check (status in ('running', 'done', 'failed'));

-- Backfill work queue: one row per slice (brand / condition / location).
create table public.backfill_slices (
  id bigint generated always as identity primary key,
  run_id bigint not null references public.scrape_runs(id) on delete cascade,
  location text,
  condition text,
  brand text,
  total int,
  next_page int not null default 1,
  last_page int,
  status text not null default 'pending' check (status in ('pending', 'done', 'split', 'error')),
  attempts int not null default 0,
  error text,
  updated_at timestamptz not null default now()
);
create index backfill_slices_pending_idx on public.backfill_slices (run_id, id) where status = 'pending';
alter table public.backfill_slices enable row level security;

-- One lock for everything that hits ikman, so ticks never overlap; paused_until backs off after a block.
create table public.crawl_lock (
  name text primary key,
  locked_until timestamptz not null default '-infinity',
  paused_until timestamptz,
  note text
);
insert into public.crawl_lock (name) values ('ikman');
alter table public.crawl_lock enable row level security;

-- Listings not seen by a finished backfill get their ad page re-checked (gone -> removed).
alter table public.listings add column recheck_requested boolean not null default false;
create index listings_detail_queue_idx on public.listings (first_seen_at desc)
  where status = 'active' and (detail_fetched_at is null or recheck_requested);

-- ---------- lock ----------
create function public.crawl_try_lock(p_seconds int) returns boolean
language sql set search_path = public as $$
  update crawl_lock set locked_until = now() + make_interval(secs => p_seconds)
  where name = 'ikman' and locked_until < now() and (paused_until is null or paused_until < now())
  returning true;
$$;

create function public.crawl_unlock() returns void
language sql set search_path = public as $$
  update crawl_lock set locked_until = '-infinity' where name = 'ikman';
$$;

create function public.crawl_pause(p_minutes int, p_note text) returns void
language sql set search_path = public as $$
  update crawl_lock set paused_until = now() + make_interval(mins => p_minutes), note = p_note where name = 'ikman';
$$;

-- ---------- backfill queue ----------
create function public.backfill_start() returns bigint
language plpgsql set search_path = public as $$
declare v_id bigint;
begin
  select id into v_id from scrape_runs where kind = 'backfill' and status = 'running' order by id limit 1;
  if v_id is not null then return v_id; end if;
  insert into scrape_runs (kind, status) values ('backfill', 'running') returning id into v_id;
  insert into backfill_slices (run_id) values (v_id); -- root: whole category
  return v_id;
end $$;

create function public.backfill_next() returns setof public.backfill_slices
language sql set search_path = public as $$
  select s.* from backfill_slices s
  join scrape_runs r on r.id = s.run_id and r.status = 'running'
  where s.status = 'pending'
  order by s.id
  limit 1;
$$;

create function public.backfill_split(p_slice_id bigint, p_total int, p_children jsonb) returns void
language sql set search_path = public as $$
  update backfill_slices set status = 'split', total = p_total, updated_at = now() where id = p_slice_id;
  insert into backfill_slices (run_id, location, condition, brand)
  select s.run_id, c->>'location', c->>'condition', c->>'brand'
  from backfill_slices s, jsonb_array_elements(p_children) c
  where s.id = p_slice_id;
$$;

create function public.backfill_progress(p_slice_id bigint, p_next_page int, p_total int, p_last_page int, p_done boolean)
returns void
language sql set search_path = public as $$
  update backfill_slices
  set next_page = p_next_page, total = p_total, last_page = p_last_page, attempts = 0, error = null,
      status = case when p_done then 'done' else 'pending' end, updated_at = now()
  where id = p_slice_id;
$$;

create function public.backfill_slice_error(p_slice_id bigint, p_error text) returns void
language sql set search_path = public as $$
  update backfill_slices
  set attempts = attempts + 1, error = p_error,
      status = case when attempts + 1 >= 3 then 'error' else 'pending' end, updated_at = now()
  where id = p_slice_id;
$$;

-- Close the run when nothing is pending. Ads it didn't see get their ad page re-checked.
create function public.backfill_finish_if_done(p_run_id bigint) returns boolean
language plpgsql set search_path = public as $$
declare v_started timestamptz; v_errors int;
begin
  if exists (select 1 from backfill_slices where run_id = p_run_id and status = 'pending') then return false; end if;
  select count(*) into v_errors from backfill_slices where run_id = p_run_id and status = 'error';
  update scrape_runs set status = 'done', finished_at = now(), errors = errors + v_errors
  where id = p_run_id and status = 'running'
  returning started_at into v_started;
  if v_started is null then return false; end if;
  -- Only trust "not seen" when every slice was crawled.
  if v_errors = 0 then
    update listings set recheck_requested = true
    where status = 'active' and last_seen_at < v_started and not recheck_requested;
  end if;
  return true;
end $$;

-- ---------- ingest ----------
create function public.ingest_taxonomy(p_rows jsonb) returns void
language sql set search_path = public as $$
  insert into model_taxonomy (brand, brand_label, ikman_key, model, model_label, ad_count)
  select distinct on (r.brand, r.ikman_key) r.brand, r.brand_label, r.ikman_key, r.model, r.model_label, r.ad_count
  from jsonb_to_recordset(p_rows) as r(brand text, brand_label text, ikman_key text, model text, model_label text, ad_count int)
  on conflict (brand, ikman_key) do update
    set brand_label = excluded.brand_label, model = excluded.model, model_label = excluded.model_label,
        ad_count = excluded.ad_count, updated_at = now();
$$;

-- Find or create the product for identity fields; null when the key is incomplete.
create function public.product_for(p_brand text, p_brand_label text, p_model text, p_model_label text,
                                   p_storage_gb int, p_condition text) returns bigint
language plpgsql set search_path = public as $$
declare v_model text; v_class text; v_id bigint;
begin
  if p_brand is null or p_model is null or p_storage_gb is null or p_condition is null or p_condition = 'unknown' then
    return null;
  end if;
  select model into v_model from model_aliases where brand = p_brand and alias = p_model;
  v_model := coalesce(v_model, p_model);
  v_class := case when p_condition = 'new' then 'new' else 'used' end; -- refurbished priced with used
  insert into products (category_id, brand, brand_label, model, model_label, storage_gb, condition_class)
  values (2003, p_brand, p_brand_label, v_model, p_model_label, p_storage_gb, v_class)
  on conflict (category_id, brand, model, storage_gb, condition_class) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from products
    where category_id = 2003 and brand = p_brand and model = v_model and storage_gb = p_storage_gb and condition_class = v_class;
  end if;
  return v_id;
end $$;

-- Upsert list-page rows (scraper/src/ingest.ts ListRow). Identity and classification fields
-- are only overwritten while the ad page hasn't been fetched (the ad page is more accurate).
create function public.ingest_list_items(p_run_id bigint, p_items jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare v_seen int; v_new int;
begin
  create temp table _in on commit drop as
  select distinct on (r.id) r.*,
         product_for(r.brand, r.brand_label, r.model, r.model_label, r.storage_gb, r.condition) as product_id,
         l.id is null as is_new,
         l.price_lkr is distinct from r.price_lkr as price_changed
  from jsonb_to_recordset(p_items) as r(
    id text, slug text, url text, title text, price_lkr int, price_raw text,
    location_city text, location_district text, is_member boolean, is_auth_dealer boolean, is_verified boolean,
    is_featured boolean, is_top_ad boolean, shop_name text, ad_type text, details text,
    image_base text, image_ids text[],
    brand text, brand_label text, model text, model_label text, model_source text,
    storage_gb int, ram_gb numeric, condition text,
    is_defective boolean, is_locked boolean, is_replica boolean, is_not_phone boolean,
    defect_severity text, defect_reasons text[], soft_notes text[])
  left join listings l on l.id = r.id;

  insert into listings as l (
    id, slug, url, category_id, title, price_lkr, price_raw, location_city, location_district,
    is_member, is_auth_dealer, is_verified, is_featured, is_top_ad, shop_name, ad_type, details,
    image_base, image_ids, brand, model, storage_gb, ram_gb, condition, product_id,
    is_defective, is_locked, is_replica, is_not_phone, defect_severity, defect_reasons, soft_notes)
  select id, slug, url, 2003, title, price_lkr, price_raw, location_city, location_district,
    is_member, is_auth_dealer, is_verified, is_featured, is_top_ad, shop_name, coalesce(ad_type, 'for_sale'), details,
    image_base, coalesce(image_ids, '{}'), brand, model, storage_gb, ram_gb, condition, product_id,
    is_defective, is_locked, is_replica, is_not_phone, defect_severity, coalesce(defect_reasons, '{}'), coalesce(soft_notes, '{}')
  from _in
  on conflict (id) do update set
    slug = excluded.slug, url = excluded.url, title = excluded.title,
    price_lkr = excluded.price_lkr, price_raw = excluded.price_raw,
    is_member = excluded.is_member, is_auth_dealer = excluded.is_auth_dealer, is_verified = excluded.is_verified,
    is_featured = excluded.is_featured, is_top_ad = excluded.is_top_ad, shop_name = excluded.shop_name,
    ad_type = excluded.ad_type, details = excluded.details,
    image_base = excluded.image_base, image_ids = excluded.image_ids,
    last_seen_at = now(), status = 'active', missed_polls = 0, recheck_requested = false,
    location_city = case when l.detail_fetched_at is null then excluded.location_city else l.location_city end,
    location_district = case when l.detail_fetched_at is null then excluded.location_district else l.location_district end,
    brand = case when l.detail_fetched_at is null then excluded.brand else l.brand end,
    model = case when l.detail_fetched_at is null then excluded.model else l.model end,
    storage_gb = case when l.detail_fetched_at is null then excluded.storage_gb else l.storage_gb end,
    ram_gb = case when l.detail_fetched_at is null then excluded.ram_gb else l.ram_gb end,
    condition = case when l.detail_fetched_at is null then excluded.condition else l.condition end,
    product_id = case when l.detail_fetched_at is null then excluded.product_id else l.product_id end,
    is_defective = case when l.detail_fetched_at is null then excluded.is_defective else l.is_defective end,
    is_locked = case when l.detail_fetched_at is null then excluded.is_locked else l.is_locked end,
    is_replica = case when l.detail_fetched_at is null then excluded.is_replica else l.is_replica end,
    is_not_phone = case when l.detail_fetched_at is null then excluded.is_not_phone else l.is_not_phone end,
    defect_severity = case when l.detail_fetched_at is null then excluded.defect_severity else l.defect_severity end,
    defect_reasons = case when l.detail_fetched_at is null then excluded.defect_reasons else l.defect_reasons end,
    soft_notes = case when l.detail_fetched_at is null then excluded.soft_notes else l.soft_notes end;

  insert into price_history (listing_id, price_lkr)
  select id, price_lkr from _in where price_changed
  on conflict do nothing;

  insert into unmatched_titles (title)
  select distinct title from _in where is_new and model_source is distinct from 'taxonomy'
  on conflict (title) do update set seen_count = unmatched_titles.seen_count + 1;

  select count(*), count(*) filter (where is_new) into v_seen, v_new from _in;
  update scrape_runs set pages = pages + 1, ads_seen = ads_seen + v_seen, ads_new = ads_new + v_new where id = p_run_id;
  return jsonb_build_object('seen', v_seen, 'new', v_new);
end $$;

-- Ad pages to fetch: never-fetched first (newest first), then re-checks.
create function public.details_next(p_limit int) returns table (id text, slug text)
language sql set search_path = public as $$
  select l.id, l.slug from listings l
  where l.status = 'active' and (l.detail_fetched_at is null or l.recheck_requested)
  order by (l.detail_fetched_at is null) desc, l.first_seen_at desc, l.id
  limit p_limit;
$$;

-- Apply an ad page (scraper/src/ingest.ts DetailRow).
create function public.ingest_detail(p_run_id bigint, p_row jsonb) returns void
language plpgsql set search_path = public as $$
declare r record; v_old int;
begin
  select * into r from jsonb_to_record(p_row) as x(
    id text, title text, description text, price_lkr int, price_raw text, attrs jsonb,
    posted_at timestamptz, deactivates_at timestamptz, view_count int,
    location_city text, location_district text, is_member boolean, is_auth_dealer boolean, is_verified boolean,
    ad_type text, brand text, brand_label text, model text, model_label text, model_source text,
    storage_gb int, ram_gb numeric, condition text,
    is_defective boolean, is_locked boolean, is_replica boolean, is_not_phone boolean,
    defect_severity text, defect_reasons text[], soft_notes text[]);
  select price_lkr into v_old from listings where id = r.id;
  if not found then return; end if;

  update listings set
    title = r.title, description = r.description, price_lkr = r.price_lkr, price_raw = r.price_raw, attrs = r.attrs,
    posted_at = r.posted_at, deactivates_at = r.deactivates_at, view_count = r.view_count,
    location_city = coalesce(r.location_city, location_city),
    location_district = coalesce(r.location_district, location_district),
    is_member = r.is_member, is_auth_dealer = r.is_auth_dealer, is_verified = r.is_verified,
    ad_type = coalesce(r.ad_type, ad_type),
    brand = coalesce(r.brand, brand), model = coalesce(r.model, model),
    storage_gb = coalesce(r.storage_gb, storage_gb), ram_gb = coalesce(r.ram_gb, ram_gb),
    condition = case when r.condition = 'unknown' then condition else r.condition end,
    is_defective = r.is_defective, is_locked = r.is_locked, is_replica = r.is_replica, is_not_phone = r.is_not_phone,
    defect_severity = r.defect_severity, defect_reasons = coalesce(r.defect_reasons, '{}'), soft_notes = coalesce(r.soft_notes, '{}'),
    detail_fetched_at = now(), recheck_requested = false, last_seen_at = now(), status = 'active'
  where id = r.id;

  -- product from the merged identity
  update listings set product_id = product_for(brand, r.brand_label, model, r.model_label, storage_gb, condition)
  where id = r.id;

  if v_old is distinct from r.price_lkr then
    insert into price_history (listing_id, price_lkr) values (r.id, r.price_lkr) on conflict do nothing;
  end if;
  update scrape_runs set pages = pages + 1, ads_seen = ads_seen + 1 where id = p_run_id;
end $$;

-- Ad page answered 404/410: the ad is gone (sold, expired or deleted).
create function public.mark_listing_gone(p_run_id bigint, p_id text) returns void
language sql set search_path = public as $$
  update listings set status = 'removed', recheck_requested = false, detail_fetched_at = coalesce(detail_fetched_at, now())
  where id = p_id;
  update scrape_runs set pages = pages + 1 where id = p_run_id;
$$;

-- Ad page fetched but unusable (parse error etc.): keep the list data, don't retry every tick.
create function public.mark_detail_failed(p_id text) returns void
language sql set search_path = public as $$
  update listings set detail_fetched_at = now(), recheck_requested = false where id = p_id;
$$;

-- Shared secret between pg_cron and the Edge Function (value lives in Vault only).
create function public.crawl_secret_ok(p_secret text) returns boolean
language sql security definer set search_path = public, vault as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'crawl_cron_secret' and decrypted_secret = p_secret);
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'crawl_try_lock(int)', 'crawl_unlock()', 'crawl_pause(int, text)', 'backfill_start()', 'backfill_next()',
    'backfill_split(bigint, int, jsonb)', 'backfill_progress(bigint, int, int, int, boolean)',
    'backfill_slice_error(bigint, text)', 'backfill_finish_if_done(bigint)', 'ingest_taxonomy(jsonb)',
    'product_for(text, text, text, text, int, text)', 'ingest_list_items(bigint, jsonb)', 'details_next(int)',
    'ingest_detail(bigint, jsonb)', 'mark_listing_gone(bigint, text)', 'mark_detail_failed(text)', 'crawl_secret_ok(text)']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- ---------- scheduling ----------
-- Call the crawl Edge Function (fire and forget; it answers at once and works in the background).
create function public.crawl_invoke(p_mode text) returns bigint
language sql security definer set search_path = public, vault, net as $$
  select net.http_post(
    url := 'https://erhrfqcbgjjepxiuupdj.supabase.co/functions/v1/crawl',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-crawl-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'crawl_cron_secret')),
    body := jsonb_build_object('mode', p_mode),
    timeout_milliseconds := 10000);
$$;
revoke all on function public.crawl_invoke(text) from public, anon, authenticated;

-- Every minute: continue a running backfill; otherwise fetch ad pages every 2nd minute
-- (~12 per tick, about 8k a day) until the queue is empty.
select cron.schedule('crawl-tick', '* * * * *', $$
  select case
    when exists (select 1 from public.scrape_runs where kind = 'backfill' and status = 'running')
      then public.crawl_invoke('backfill')
    when extract(minute from now())::int % 2 = 0
      and exists (select 1 from public.listings where status = 'active' and (detail_fetched_at is null or recheck_requested))
      then public.crawl_invoke('details')
  end;
$$);

-- Weekly full backfill: Monday 03:07 Sri Lanka time (UTC+5:30).
select cron.schedule('backfill-weekly', '37 21 * * 0', $$ select public.backfill_start(); $$);
