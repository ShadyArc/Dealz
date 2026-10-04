-- Graphics cards (ikman VGA Cards) next to phones. Our category 9021 (gpu.ts); phones stay 2003.
--   - products are looked up per category (product_for_cat); product_for stays the phone shortcut;
--   - the crawler sends category_id with each row; ad pages keep the listing's category;
--   - a daily sweep of all VGA Cards pages, a few per poll (gpu_sweep_next / gpu_sweep_done);
--     cards not seen in a finished sweep get re-checked (sold ads disappear without notice);
--   - my_feed gets category_id so the app can show phones or cards;
--   - alerts for cards only when the account turns them on (notification_prefs.includeGpus);
--   - the AI check gets each ad's category (cards have their own fault list).

insert into public.categories (id, slug, name, enabled) values (9021, 'vga-cards', 'Graphics Cards', true)
on conflict (id) do nothing;

create or replace function public.product_for_cat(p_category int, p_brand text, p_brand_label text, p_model text,
  p_model_label text, p_storage_gb integer, p_condition text) returns bigint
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
  values (p_category, p_brand, p_brand_label, v_model, p_model_label, p_storage_gb, v_class)
  on conflict (category_id, brand, model, storage_gb, condition_class) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from products
    where category_id = p_category and brand = p_brand and model = v_model and storage_gb = p_storage_gb and condition_class = v_class;
  end if;
  return v_id;
end $$;

create or replace function public.product_for(p_brand text, p_brand_label text, p_model text, p_model_label text,
  p_storage_gb integer, p_condition text) returns bigint
language sql set search_path = public as $$
  select product_for_cat(2003, p_brand, p_brand_label, p_model, p_model_label, p_storage_gb, p_condition);
$$;

-- daily sweep of the VGA Cards pages
alter table public.app_settings add column gpu_sweep_page int, add column gpu_sweep_started_at timestamptz;

create function public.gpu_sweep_next() returns int
language plpgsql set search_path = public as $$
declare s app_settings;
begin
  select * into s from app_settings where id = 1 for update;
  if s.gpu_sweep_page is not null then return s.gpu_sweep_page; end if;
  if s.gpu_sweep_started_at is null or s.gpu_sweep_started_at < now() - interval '20 hours' then
    update app_settings set gpu_sweep_page = 1, gpu_sweep_started_at = now() where id = 1;
    return 1;
  end if;
  return null;
end $$;

create function public.gpu_sweep_done(p_page int, p_last boolean) returns void
language plpgsql set search_path = public as $$
declare v_started timestamptz;
begin
  if not p_last then
    update app_settings set gpu_sweep_page = p_page + 1 where id = 1;
    return;
  end if;
  update app_settings set gpu_sweep_page = null where id = 1 returning gpu_sweep_started_at into v_started;
  -- not seen anywhere in the whole sweep: sold or removed? the ad page tells (an unchanged ad's
  -- last_seen_at moves at most hourly, hence the hour of slack)
  update listings set recheck_requested = true
  where category_id = 9021 and status = 'active' and not recheck_requested
    and last_seen_at < v_started - interval '1 hour';
end $$;

do $$
declare f text;
begin
  foreach f in array array['gpu_sweep_next()', 'gpu_sweep_done(int, boolean)', 'product_for_cat(int, text, text, text, text, integer, text)']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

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
         product_for_cat(coalesce(r.category_id, 2003), r.brand, r.brand_label, r.model, r.model_label, r.storage_gb, r.condition) as product_id,
         l.id is null as is_new,
         l.price_lkr is distinct from r.price_lkr as price_changed
  from jsonb_to_recordset(p_items) as r(
    id text, category_id int, slug text, url text, title text, price_lkr int, price_raw text,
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
  select id, slug, url, coalesce(category_id, 2003), title, price_lkr, price_raw, nullif(location_city, location_district), location_district,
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
  select distinct title from _in where is_new and model_source is distinct from 'taxonomy' and coalesce(category_id, 2003) = 2003
  on conflict (title) do update set seen_count = unmatched_titles.seen_count + 1;

  select count(*), count(*) filter (where is_new) into v_seen, v_new from _in;
  update scrape_runs set pages = pages + 1, ads_seen = ads_seen + v_seen, ads_new = ads_new + v_new where id = p_run_id;
  return jsonb_build_object('seen', v_seen, 'new', v_new);
end $function$;

create or replace function public.ingest_detail(p_run_id bigint, p_row jsonb) returns void
language plpgsql set search_path = public as $$
declare r record; v_old int; v_keep boolean;
begin
  select * into r from jsonb_to_record(p_row) as x(
    id text, title text, description text, price_lkr int, price_raw text, attrs jsonb,
    posted_at timestamptz, deactivates_at timestamptz, view_count int,
    location_city text, location_district text, is_member boolean, is_auth_dealer boolean, is_verified boolean,
    ad_type text, brand text, brand_label text, model text, model_label text, model_source text,
    storage_gb int, ram_gb numeric, condition text,
    is_defective boolean, is_locked boolean, is_replica boolean, is_not_phone boolean,
    defect_severity text, defect_reasons text[], soft_notes text[]);
  select price_lkr, llm_desc_md5 is not distinct from llm_text_md5(r.title, r.description)
    into v_old, v_keep from listings where id = r.id;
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
    is_defective = case when v_keep then is_defective else r.is_defective end,
    is_locked = case when v_keep then is_locked else r.is_locked end,
    is_replica = case when v_keep then is_replica else r.is_replica end,
    is_not_phone = case when v_keep then is_not_phone else r.is_not_phone end,
    defect_severity = case when v_keep then defect_severity else r.defect_severity end,
    defect_reasons = case when v_keep then defect_reasons else coalesce(r.defect_reasons, '{}') end,
    soft_notes = case when v_keep then soft_notes else coalesce(r.soft_notes, '{}') end,
    llm_attempts = case when v_keep then llm_attempts else 0 end,
    detail_fetched_at = now(), recheck_requested = false, last_seen_at = now(), status = 'active'
  where id = r.id;

  -- product from the merged identity
  update listings set product_id = product_for_cat(category_id, brand, r.brand_label, model, r.model_label, storage_gb, condition)
  where id = r.id;

  if v_old is distinct from r.price_lkr then
    insert into price_history (listing_id, price_lkr) values (r.id, r.price_lkr) on conflict do nothing;
  end if;
  update scrape_runs set pages = pages + 1, ads_seen = ads_seen + 1 where id = p_run_id;
end $$;

create or replace function public.llm_next(p_limit int) returns jsonb
language plpgsql set search_path = public as $$
declare s app_settings; v jsonb;
begin
  select * into s from app_settings where id = 1;
  if not s.llm_enabled then return null; end if;
  if (select count(*) from llm_calls where at > now() - interval '24 hours') >= s.llm_daily_cap then return null; end if;
  -- rate limited: wait 15 min; 3 failures in a row: wait 10 min
  if exists (select 1 from llm_calls where status = 429 and at > now() - interval '15 minutes') then return null; end if;
  if (select count(*) = 3 and bool_and(error is not null) and max(at) > now() - interval '10 minutes'
      from (select error, at from llm_calls order by id desc limit 3) x) then return null; end if;

  with pick as (
    select l.id from listings l
    where l.status = 'active' and l.detail_fetched_at is not null
      and l.llm_desc_md5 is distinct from llm_text_md5(l.title, l.description)
      and l.llm_attempts < 3
      and (l.llm_claimed_at is null or l.llm_claimed_at < now() - interval '3 minutes')
      and (l.feed in ('deals', 'suspicious', 'damaged') or l.pct_below_median >= 5)
    order by (l.first_seen_at > now() - interval '2 hours') desc,   -- new ads first (alerts wait for them)
             case l.feed when 'deals' then 0 when 'damaged' then 1 when 'suspicious' then 2 else 3 end,
             l.pct_below_median desc nulls last, l.id
    limit p_limit
    for update skip locked
  ), claimed as (
    update listings l set llm_claimed_at = now(), llm_attempts = l.llm_attempts + 1
    from pick where l.id = pick.id
    returning l.id, l.category_id, l.title, l.description, l.condition, l.price_lkr
  )
  select jsonb_build_object('model', s.llm_model, 'ads', coalesce(jsonb_agg(to_jsonb(c)), '[]')) into v from claimed c;
  return v;
end $$;

create or replace view public.my_feed with (security_invoker = true) as
with cfg as (
  select coalesce(up.deal_settings -> 'deal_tiers', s.deal_tiers) as deal_tiers,
         coalesce((up.deal_settings ->> 'suspicious_cutoff_pct')::numeric, s.suspicious_cutoff_pct) as sus,
         coalesce(up.deal_settings -> 'damaged_tiers', s.damaged_tiers) as dmg_tiers,
         severity_rank(coalesce(up.deal_settings ->> 'damaged_min_severity', s.damaged_min_severity)) as dmg_rank,
         coalesce(up.deal_settings ->> 'price_basis', s.price_basis) as basis
  from public.app_settings s
  left join public.user_prefs up on up.user_id = auth.uid()
  where s.id = 1
), priced as (
  -- the price deals are compared with: lowest working price or the typical (median) price
  -- market stats joined directly (not through listing_market, which would read listings a second time)
  select l.*, m.median as typical_median, m.low_price, m.p25, m.p75, m.sample_size,
         case when c.basis = 'low' and m.low_price is not null then m.low_price else m.median end as bm,
         c.deal_tiers, c.sus, c.dmg_tiers, c.dmg_rank
  from public.listings l
  cross join cfg c
  left join public.products p on p.id = l.product_id
  left join public.products pu on pu.category_id = p.category_id and pu.brand = p.brand and pu.model = p.model
    and pu.storage_gb = p.storage_gb and pu.condition_class = 'used'
  left join public.price_stats m on m.product_id = pu.id and m.sample_size > 0
  where l.status = 'active' and not l.is_not_phone
), base as (
  select l.id, l.url, l.slug, l.title, l.brand, l.model, l.storage_gb, l.condition, l.price_lkr,
         l.location_city, l.location_district, l.is_member, l.is_verified, l.shop_name,
         l.image_base, l.image_ids, l.posted_at, l.first_seen_at, l.view_count,
         case when l.bm is null or l.price_lkr is null then null
              else round((l.bm - l.price_lkr)::numeric / l.bm * 100, 1) end as pct_below_median,
         l.defect_severity, l.defect_reasons, l.soft_notes, l.is_locked, l.is_replica,
         l.bm as median, l.p25, l.p75, l.sample_size, l.bm - l.price_lkr as gap_lkr,
         (l.is_defective or l.is_locked)
           and public.severity_rank(coalesce(l.defect_severity, 'critical')) >= l.dmg_rank as damaged,
         l.deal_tiers, l.sus, l.dmg_tiers, l.typical_median, l.low_price, l.category_id
  from priced l
), tiered as (
  select b.*,
         case when b.pct_below_median is null or b.pct_below_median <= 0 or b.is_replica then null
              when b.damaged then public.tier_for(b.pct_below_median, b.gap_lkr, b.dmg_tiers)
              when b.pct_below_median > b.sus then null
              else public.tier_for(b.pct_below_median, b.gap_lkr, b.deal_tiers) end as my_tier
  from base b
)
select id, url, slug, title, brand, model, storage_gb, condition, price_lkr,
       location_city, location_district, is_member, is_verified, shop_name,
       image_base, image_ids, posted_at, first_seen_at, view_count,
       case when pct_below_median is null or pct_below_median <= 0 or is_replica then 'none'
            when damaged then case when my_tier is null then 'none' else 'damaged' end
            when pct_below_median > sus then 'suspicious'
            when my_tier is null then 'none' else 'deals' end as feed,
       my_tier as tier, pct_below_median, defect_severity, defect_reasons, soft_notes, is_locked,
       median, p25, p75, sample_size, gap_lkr, typical_median, low_price, category_id
from tiered;

create or replace function public.notify_deals() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s app_settings;
  d record;
  msgs jsonb := '[]';
  devs uuid[] := '{}';
  v_devices int := 0;
  v_ads int := 0;
  v_rows jsonb;
begin
  perform push_check_tickets();
  select * into s from app_settings where id = 1;

  -- (device, ad) pairs to alert, kept as jsonb so the function can run twice in one transaction
  with recent as (
    -- 26 h covers the daily roundup; each phone narrows it to its own window below
    select id from listings where first_seen_at > now() - interval '26 hours'
    union
    select listing_id from price_history where seen_at > now() - interval '26 hours'
  ), cand as (
    select l.id, l.title, l.price_lkr, l.location_district, m.median as typical, m.low_price,
           l.is_defective, l.is_locked, l.is_replica, l.defect_severity,
           l.shop_name, l.brand, l.model, l.storage_gb, l.category_id,
           l.defect_reasons, l.first_seen_at, l.posted_at,
           h.prev_price, h.changed_at
    from recent r
    join listings l on l.id = r.id
    left join listing_market m on m.listing_id = l.id
    left join lateral (
      select (select h2.price_lkr from price_history h2
              where h2.listing_id = l.id and h2.seen_at < h1.seen_at order by h2.seen_at desc limit 1) as prev_price,
             h1.seen_at as changed_at
      from price_history h1 where h1.listing_id = l.id order by h1.seen_at desc limit 1
    ) h on true
    where l.status = 'active'
      -- wait for the ad page: the description is where faults show up
      and l.detail_fetched_at is not null
      -- and for the AI check of it (M6), up to 15 minutes
      and (not s.llm_enabled or l.llm_desc_md5 = llm_text_md5(l.title, l.description) or l.llm_attempts >= 3
           or l.detail_fetched_at < now() - interval '15 minutes')
      and (l.first_seen_at > now() - interval '26 hours' or h.changed_at > now() - interval '26 hours')
      and l.pct_below_median > 0 and not l.is_not_phone   -- feed + tier are per account (below)
  ), flagged as (
    select c.*,
           c.prev_price > c.price_lkr as is_drop,
           -- new ad: posted recently (not an old ad the full crawl found)
           c.posted_at > now() - interval '2 days' as is_new
    from cand c
  ), per_device as (
    -- each phone uses its account's alert settings; phones not signed in (app 1.2) the app-wide ones
    select dv.id as device_id, dv.expo_push_token as token, dv.created_at as device_created_at, f.*, pp.timing,
           bp.pct, bp.gap, uf.feed, ut.tier,
           case
             when f.is_drop and f.changed_at > now() - ww.w and coalesce((pp.p ->> 'priceDrops')::boolean, true)
               then 'drop:' || f.price_lkr
             when f.is_new and f.first_seen_at > now() - ww.w then 'deal'
           end as kind
    from flagged f
    cross join devices dv
    left join user_prefs up on up.user_id = dv.user_id
    -- the account's alert settings and deal levels (missing keys: app-wide defaults)
    cross join lateral (select coalesce(up.notification_prefs, s.notification_prefs) as p,
                               coalesce(up.deal_settings -> 'deal_tiers', s.deal_tiers) as dt,
                               coalesce((up.deal_settings ->> 'suspicious_cutoff_pct')::numeric, s.suspicious_cutoff_pct) as sus,
                               coalesce(up.deal_settings -> 'damaged_tiers', s.damaged_tiers) as dmt,
                               severity_rank(coalesce(up.deal_settings ->> 'damaged_min_severity', s.damaged_min_severity)) as dr,
                               coalesce(up.deal_settings ->> 'price_basis', s.price_basis) as basis,
                               coalesce(coalesce(up.notification_prefs, s.notification_prefs) ->> 'timing', 'instant') as timing) pp
    -- what counts as new for this phone: the last 6 h (instant / bundles), the last 26 h (daily roundup)
    cross join lateral (select case when pp.timing = 'daily' then interval '26 hours' else interval '6 hours' end as w) ww
    -- % and rupees below the account's comparison price (lowest working or typical)
    cross join lateral (select case when pp.basis = 'low' and f.low_price is not null then f.low_price else f.typical end as bm) bb
    cross join lateral (select round((bb.bm - f.price_lkr)::numeric / bb.bm * 100, 1) as pct, bb.bm - f.price_lkr as gap) bp
    -- same routing as score_listings / my_feed, with this account's levels
    cross join lateral (select (f.is_defective or f.is_locked)
                               and severity_rank(coalesce(f.defect_severity, 'critical')) >= pp.dr as dmg) dd
    cross join lateral (select case when f.is_replica then null
                                    when dd.dmg then tier_for(bp.pct, bp.gap, pp.dmt)
                                    when bp.pct > pp.sus then null
                                    else tier_for(bp.pct, bp.gap, pp.dt) end as tier) ut
    cross join lateral (select case when f.is_replica then 'none'
                                    when dd.dmg then case when ut.tier is null then 'none' else 'damaged' end
                                    when bp.pct > pp.sus then 'suspicious'
                                    when ut.tier is null then 'none' else 'deals' end as feed) uf
    where dv.disabled_at is null
      and bp.pct > 0
      -- graphics cards only for accounts that turned them on (phones are the default)
      and (f.category_id = 2003 or coalesce((pp.p ->> 'includeGpus')::boolean, false))
      -- personal alert timing: instant, or a bundle every 15 min / hour, or a daily roundup at 7 pm (Sri Lanka)
      and case pp.timing
            when '15m' then dv.last_alert_at is null or dv.last_alert_at < now() - interval '15 minutes'
            when '1h' then dv.last_alert_at is null or dv.last_alert_at < now() - interval '1 hour'
            when 'daily' then (now() at time zone 'Asia/Colombo')::time >= '19:00'
                              and (dv.last_alert_at is null
                                   or (dv.last_alert_at at time zone 'Asia/Colombo')::date < (now() at time zone 'Asia/Colombo')::date)
            else true end
      and coalesce((pp.p ->> 'enabled')::boolean, true)
      and (   (uf.feed = 'deals'
               and coalesce((select (t ->> 'minPct')::numeric from jsonb_array_elements(pp.dt) t where t ->> 'name' = ut.tier), 0)
                   >= coalesce((select (t ->> 'minPct')::numeric from jsonb_array_elements(pp.dt) t
                                where t ->> 'name' = pp.p ->> 'minTier'), 0))
           or (uf.feed = 'suspicious' and coalesce((pp.p ->> 'includeSuspicious')::boolean, false))
           or (uf.feed = 'damaged' and coalesce((pp.p ->> 'includeDamaged')::boolean, false)))
      and (jsonb_array_length(coalesce(pp.p -> 'districts', '[]')) = 0 or pp.p -> 'districts' ? f.location_district)
      and (pp.p ->> 'maxPrice' is null or f.price_lkr <= (pp.p ->> 'maxPrice')::numeric)
  )
  select coalesce(jsonb_agg(x), '[]') into v_rows from (
  -- shops repost the same phone at the same price: one alert per shop + phone + price
  select distinct on (k.device_id, coalesce(k.shop_name || '|' || k.brand || '|' || k.model || '|' || k.storage_gb || '|' || k.price_lkr, k.id))
         k.*
  from per_device k
  where k.kind is not null
    -- a newly added phone gets new ads from now on, not the backlog
    and greatest(k.first_seen_at, coalesce(k.changed_at, k.first_seen_at)) > k.device_created_at - interval '1 hour'
    and not exists (select 1 from notifications_sent ns
                    where ns.listing_id = k.id and ns.device_id = k.device_id and ns.kind = k.kind)
    -- the price was cut before this phone's deal alert went out: that alert already had the new price
    and not (k.kind like 'drop:%' and exists (select 1 from notifications_sent ns
             where ns.listing_id = k.id and ns.device_id = k.device_id and ns.sent_at > k.changed_at))
    and not (k.shop_name is not null and exists (
             select 1 from notifications_sent ns join listings o on o.id = ns.listing_id
             where ns.device_id = k.device_id and ns.sent_at > now() - interval '7 days' and o.id <> k.id
               and o.shop_name = k.shop_name and o.brand = k.brand and o.model = k.model
               and o.storage_gb is not distinct from k.storage_gb and o.price_lkr = k.price_lkr))
  order by k.device_id, coalesce(k.shop_name || '|' || k.brand || '|' || k.model || '|' || k.storage_gb || '|' || k.price_lkr, k.id), k.first_seen_at
  ) x;

  for d in
    select device_id, token, count(*) as n,
           jsonb_agg(jsonb_build_object('id', id, 'text',
             push_text(kind, feed, tier, title, price_lkr, prev_price, pct, gap, location_district, defect_reasons))
             order by pct desc) as ads
    from jsonb_to_recordset(v_rows) as r(device_id uuid, token text, id text, kind text, feed text, tier text, title text,
      price_lkr int, prev_price int, pct numeric, gap numeric, location_district text, defect_reasons text[])
    group by device_id, token
  loop
    v_devices := v_devices + 1;
    v_ads := v_ads + d.n;
    if d.n <= 3 then
      select msgs || jsonb_agg(jsonb_build_object(
               'to', d.token, 'title', a -> 'text' ->> 'title', 'body', a -> 'text' ->> 'body',
               'data', jsonb_build_object('id', a ->> 'id'),
               'channelId', 'deals', 'sound', 'default', 'priority', 'high')),
             devs || array_agg(d.device_id)
      into msgs, devs
      from jsonb_array_elements(d.ads) a;
    else
      -- many at once (a bundle, the daily roundup, or after a pause): one summary instead of a burst
      msgs := msgs || jsonb_build_array(jsonb_build_object(
        'to', d.token, 'title', d.n || ' new alerts',
        'body', 'Best: ' || (d.ads -> 0 -> 'text' ->> 'title') || ' · ' || (d.ads -> 0 -> 'text' ->> 'body'),
        'data', jsonb_build_object('screen', 'deals'),
        'channelId', 'deals', 'sound', 'default', 'priority', 'high'));
      devs := devs || d.device_id;
    end if;
  end loop;

  update devices set last_alert_at = now() where id = any (devs);

  insert into notifications_sent (listing_id, device_id, kind)
  select id, device_id, kind from jsonb_to_recordset(v_rows) as r(device_id uuid, token text, id text, kind text, feed text, tier text, title text,
      price_lkr int, prev_price int, pct numeric, gap numeric, location_district text, defect_reasons text[])
  on conflict do nothing;

  -- Expo takes up to 100 messages per request
  for i in 0 .. coalesce(jsonb_array_length(msgs), 0) - 1 by 100 loop
    perform push_send(
      (select jsonb_agg(e order by o) from jsonb_array_elements(msgs) with ordinality x(e, o) where o > i and o <= i + 100),
      devs[i + 1 : i + 100]);
  end loop;

  return jsonb_build_object('devices', v_devices, 'ads', v_ads, 'messages', jsonb_array_length(msgs));
end $$;
