-- Deals can be compared with the LOWEST WORKING PRICE (average of the cheap end of clean ads,
-- 10th-35th percentile) instead of the typical (median) price: "cheaper than the cheap working ones".
-- Per account (user_prefs.deal_settings.price_basis: 'low' | 'typical'); app default 'low' (owner).
-- listings.pct_below_median stays vs the typical price (app-wide scoring, AI check selection).

alter table public.price_stats add column low_price int;
alter table public.app_settings add column price_basis text not null default 'low' check (price_basis in ('low', 'typical'));

create or replace view public.listing_market with (security_invoker = true) as
select l.id as listing_id, pu.id as market_product_id, s.median, s.p25, s.p75, s.sample_size, s.shop_median, s.low_price
from listings l
join products p on p.id = l.product_id
join products pu on pu.category_id = p.category_id and pu.brand = p.brand and pu.model = p.model
  and pu.storage_gb = p.storage_gb and pu.condition_class = 'used'
join price_stats s on s.product_id = pu.id and s.sample_size > 0;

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
    shop_median = excluded.shop_median, low_price = excluded.low_price;
  -- products that no longer have enough clean ads keep their last numbers but stop counting (n = 0)
  update price_stats s set sample_size = 0, computed_at = now()
  where sample_size > 0 and not exists (select 1 from _stats t where t.product_id = s.product_id);

  select count(*) into v_n from _stats;
  return v_n;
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
  select l.*, m.median as typical_median, m.low_price, m.p25, m.p75, m.sample_size,
         case when c.basis = 'low' and m.low_price is not null then m.low_price else m.median end as bm,
         c.deal_tiers, c.sus, c.dmg_tiers, c.dmg_rank
  from public.listings l
  cross join cfg c
  left join public.listing_market m on m.listing_id = l.id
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
         l.deal_tiers, l.sus, l.dmg_tiers, l.typical_median, l.low_price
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
       median, p25, p75, sample_size, gap_lkr, typical_median, low_price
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
    select id from listings where first_seen_at > now() - interval '6 hours'
    union
    select listing_id from price_history where seen_at > now() - interval '6 hours'
  ), cand as (
    select l.id, l.title, l.price_lkr, l.location_district, m.median as typical, m.low_price,
           l.is_defective, l.is_locked, l.is_replica, l.defect_severity,
           l.shop_name, l.brand, l.model, l.storage_gb,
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
      and (l.first_seen_at > now() - interval '6 hours' or h.changed_at > now() - interval '6 hours')
      and l.pct_below_median > 0 and not l.is_not_phone   -- feed + tier are per account (below)
  ), flagged as (
    select c.*,
           c.prev_price > c.price_lkr and c.changed_at > now() - interval '6 hours' as is_drop,
           -- new ad: first seen recently and posted recently (not an old ad the full crawl found)
           c.first_seen_at > now() - interval '6 hours' and c.posted_at > now() - interval '2 days' as is_new
    from cand c
  ), per_device as (
    -- each phone uses its account's alert settings; phones not signed in (app 1.2) the app-wide ones
    select dv.id as device_id, dv.expo_push_token as token, dv.created_at as device_created_at, f.*,
           bp.pct, bp.gap, uf.feed, ut.tier,
           case
             when f.is_drop and coalesce((pp.p ->> 'priceDrops')::boolean, true) then 'drop:' || f.price_lkr
             when f.is_new then 'deal'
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
                               coalesce(up.deal_settings ->> 'price_basis', s.price_basis) as basis) pp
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
      -- many at once (e.g. after a pause): one summary instead of a burst
      msgs := msgs || jsonb_build_array(jsonb_build_object(
        'to', d.token, 'title', d.n || ' new alerts',
        'body', 'Best: ' || (d.ads -> 0 -> 'text' ->> 'title') || ' · ' || (d.ads -> 0 -> 'text' ->> 'body'),
        'data', jsonb_build_object('screen', 'deals'),
        'channelId', 'deals', 'sound', 'default', 'priority', 'high'));
      devs := devs || d.device_id;
    end if;
  end loop;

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
