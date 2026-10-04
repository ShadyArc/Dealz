-- Disk IO budget (Supabase warning, 2026-10-04). The database is small (125 MB, fits in memory),
-- so the IO was writes and temp files:
--   1. score_listings / recompute_price_stats sorted and hashed all active ads in 2 MB of
--      work_mem (the compute size's default) and spilled to temp files on every run
--      (every 2 and 10 minutes): give them 32 MB.
--   2. Every list-page poll rewrote every ad on the page just to move last_seen_at (778k row
--      versions for 55k ads). Unchanged ads now get last_seen_at moved at most hourly; anything
--      that changed, ads not yet fully read, rechecks, and backfill runs (which compare
--      last_seen_at with their start) still write every time.
--   3. price_stats rewrote every product every 10 minutes; now only rows whose numbers changed.

create or replace function public.ingest_list_items(p_run_id bigint, p_items jsonb)
 returns jsonb
 language plpgsql
 set search_path to 'public'
as $function$
declare v_seen int; v_new int; v_backfill boolean;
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

  select kind = 'backfill' into v_backfill from scrape_runs where id = p_run_id;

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
    soft_notes = case when l.detail_fetched_at is null then excluded.soft_notes else l.soft_notes end
  -- unchanged ad seen again: only worth a write once an hour
  where coalesce(v_backfill, false)
     or l.detail_fetched_at is null or l.recheck_requested or l.status <> 'active' or l.missed_polls <> 0
     or l.last_seen_at < now() - interval '1 hour'
     or (l.slug, l.url, l.title, l.price_lkr, l.price_raw, l.is_member, l.is_auth_dealer, l.is_verified,
         l.is_featured, l.is_top_ad, l.shop_name, l.ad_type, l.details, l.image_base, l.image_ids)
        is distinct from
        (excluded.slug, excluded.url, excluded.title, excluded.price_lkr, excluded.price_raw, excluded.is_member,
         excluded.is_auth_dealer, excluded.is_verified, excluded.is_featured, excluded.is_top_ad, excluded.shop_name,
         excluded.ad_type, excluded.details, excluded.image_base, excluded.image_ids);

  insert into price_history (listing_id, price_lkr)
  select id, price_lkr from _in where price_changed
  on conflict do nothing;

  insert into unmatched_titles (title)
  select distinct title from _in where is_new and model_source is distinct from 'taxonomy'
  on conflict (title) do update set seen_count = unmatched_titles.seen_count + 1;

  select count(*), count(*) filter (where is_new) into v_seen, v_new from _in;
  update scrape_runs set pages = pages + 1, ads_seen = ads_seen + v_seen, ads_new = ads_new + v_new where id = p_run_id;
  return jsonb_build_object('seen', v_seen, 'new', v_new);
end $function$;

create or replace function public.recompute_price_stats() returns int
language plpgsql set search_path = public as $$
declare v_min int; v_n int;
begin
  select min_sample_size into v_min from app_settings where id = 1;

  create temp table _stats on commit drop as
  with raw as (
    -- one sample per shop (its median), one per private ad
    select l.product_id, pr.brand, l.shop_name is not null as shop,
           percentile_cont(0.5) within group (order by l.price_lkr)::numeric as p
    from listings l join products pr on pr.id = l.product_id and pr.condition_class = 'used'
    where l.status = 'active' and l.price_lkr is not null
      and not l.is_defective and not l.is_locked and not l.is_replica and not l.is_not_phone
    group by l.product_id, pr.brand, l.shop_name is not null, coalesce('shop:' || l.shop_name, l.id)
  ), ratios as (
    select product_id, brand,
           (percentile_cont(0.5) within group (order by p) filter (where shop))
             / nullif(percentile_cont(0.5) within group (order by p) filter (where not shop), 0) as r
    from raw group by product_id, brand
    having count(*) filter (where shop) >= 5 and count(*) filter (where not shop) >= 5
  ), brand_markup as (
    select brand, percentile_cont(0.5) within group (order by r) as m, count(*) as n from ratios group by brand
  ), overall as (
    select coalesce(percentile_cont(0.5) within group (order by r), 1.0) as m from ratios
  ), clean as (
    select r.product_id, r.shop,
           least(1.25, greatest(1.0, case when bm.n >= 5 then bm.m else o.m end))::numeric as markup,
           case when r.shop then r.p / least(1.25, greatest(1.0, case when bm.n >= 5 then bm.m else o.m end))::numeric
                else r.p end as p
    from raw r cross join overall o left join brand_markup bm on bm.brand = r.brand
  ), fences as (
    select product_id,
           percentile_cont(0.25) within group (order by p) as q1,
           percentile_cont(0.75) within group (order by p) as q3
    from clean group by product_id having count(*) >= v_min
  ), kept as (
    select c.product_id, c.p, c.markup, c.shop,
           row_number() over (partition by c.product_id order by c.p) as rn,
           percent_rank() over (partition by c.product_id order by c.p) as pr,
           count(*) over (partition by c.product_id) as n
    from clean c join fences f using (product_id)
    where c.p between f.q1 - 3 * (f.q3 - f.q1) and f.q3 + 3 * (f.q3 - f.q1)
  )
  select product_id, max(n)::int as n, max(markup) as markup,
         -- what shops themselves ask (unscaled), shown next to the market; needs 3+ shops
         case when count(*) filter (where shop) >= 3
              then round((percentile_cont(0.5) within group (order by p * markup) filter (where shop))::numeric)::int end as shop_median,
         round((percentile_cont(0.5) within group (order by p))::numeric)::int as median,
         -- lowest working price: average of the cheap end (10th-35th percentile; the cheapest 10% are
         -- mostly scams, typos and hidden faults); the 25th percentile when too few ads for a band
         coalesce(round(avg(p) filter (where pr between 0.10 and 0.35))::int,
                  round((percentile_cont(0.25) within group (order by p))::numeric)::int) as low_price,
         round((percentile_cont(0.25) within group (order by p))::numeric)::int as p25,
         round((percentile_cont(0.75) within group (order by p))::numeric)::int as p75,
         round(avg(p) filter (where rn > floor(n * 0.1) and rn <= n - floor(n * 0.1)))::int as trimmed_mean
  from kept group by product_id having max(n) >= v_min;

  insert into price_stats (product_id, computed_at, sample_size, median, p25, p75, trimmed_mean, shop_markup, shop_median, low_price)
  select product_id, now(), n, median, p25, p75, trimmed_mean, round(markup, 3), shop_median, low_price from _stats
  on conflict (product_id) do update set
    computed_at = excluded.computed_at, sample_size = excluded.sample_size, median = excluded.median,
    p25 = excluded.p25, p75 = excluded.p75, trimmed_mean = excluded.trimmed_mean, shop_markup = excluded.shop_markup,
    shop_median = excluded.shop_median, low_price = excluded.low_price
  -- unchanged numbers: leave the row alone (no write)
  where (price_stats.sample_size, price_stats.median, price_stats.p25, price_stats.p75, price_stats.trimmed_mean,
         price_stats.shop_markup, price_stats.shop_median, price_stats.low_price)
        is distinct from
        (excluded.sample_size, excluded.median, excluded.p25, excluded.p75, excluded.trimmed_mean,
         excluded.shop_markup, excluded.shop_median, excluded.low_price);
  -- products that no longer have enough clean ads keep their last numbers but stop counting (n = 0)
  update price_stats s set sample_size = 0, computed_at = now()
  where sample_size > 0 and not exists (select 1 from _stats t where t.product_id = s.product_id);

  select count(*) into v_n from _stats;
  return v_n;
end $$;

-- after the replacements above (create or replace resets function settings)
alter function public.score_listings() set work_mem = '32MB';
alter function public.refresh_pricing() set work_mem = '32MB';
alter function public.recompute_price_stats() set work_mem = '32MB';
