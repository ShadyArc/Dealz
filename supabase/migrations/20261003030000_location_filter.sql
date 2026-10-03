-- Location filter support (plan section 10: filter by location/district).
-- List pages only name the district for most ads; the town comes from the ad page.
-- The app filters deal_feed on location_district, and on location_city (the town) once ad pages are in.

-- Drop the district-copied-into-city values written before the ingest fix.
update public.listings set location_city = null
where detail_fetched_at is null and location_city = location_district;

create index listings_district_idx on public.listings (location_district) where status = 'active';

-- Picker data: districts with their towns, counting active ads and current deals.
create view public.location_options with (security_invoker = true) as
select location_district as district,
       location_city as town,               -- null row = ads whose town isn't known yet
       count(*) as ads,
       count(*) filter (where feed = 'deals') as deals
from public.listings
where status = 'active' and location_district is not null
group by grouping sets ((location_district), (location_district, location_city))
order by location_district, location_city nulls first;

-- Default location filter for the feed, and a location filter for alerts (M5).
-- Empty lists = everywhere.
alter table public.app_settings
  alter column feed_defaults set default
    '{"sort":"best","category":"mobile-phones","hideOlderThanDays":null,"showMembers":true,"districts":[],"towns":[]}',
  alter column notification_prefs set default
    '{"enabled":true,"minTier":"Deal","watchlist":[],"maxPrice":null,"quietHours":null,"includeSuspicious":false,"includeDamaged":false,"priceDrops":true,"districts":[]}';
update public.app_settings
set feed_defaults = '{"districts":[],"towns":[]}'::jsonb || feed_defaults,
    notification_prefs = '{"districts":[]}'::jsonb || notification_prefs
where id = 1;

-- Ingest: a list-page "city" that is just the district name is not a town (older crawler
-- builds send it; scraper/src/ingest.ts no longer does).
create or replace function public.ingest_list_items(p_run_id bigint, p_items jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare v_seen int; v_new int;
begin
  drop table if exists _in; -- a second call in the same transaction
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
  select id, slug, url, 2003, title, price_lkr, price_raw, nullif(location_city, location_district), location_district,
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
