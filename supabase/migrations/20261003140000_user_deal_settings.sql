-- Every account sets its own deal levels, suspicious cutoff, damaged levels and fault threshold
-- (user_prefs.deal_settings; a missing key falls back to app_settings). my_feed works out each
-- active ad's feed + tier with the viewer's settings; the app reads it for the feeds, tier counts
-- and search. listings.feed/tier stay the app-wide scoring (AI check selection, stats).
-- Alerts use each phone's account levels too.

alter table public.user_prefs add column deal_settings jsonb not null default '{}';

create index listings_active_pct_idx on public.listings (pct_below_median desc) where status = 'active';

create view public.my_feed with (security_invoker = true) as
with cfg as (
  select coalesce(up.deal_settings -> 'deal_tiers', s.deal_tiers) as deal_tiers,
         coalesce((up.deal_settings ->> 'suspicious_cutoff_pct')::numeric, s.suspicious_cutoff_pct) as sus,
         coalesce(up.deal_settings -> 'damaged_tiers', s.damaged_tiers) as dmg_tiers,
         severity_rank(coalesce(up.deal_settings ->> 'damaged_min_severity', s.damaged_min_severity)) as dmg_rank
  from public.app_settings s
  left join public.user_prefs up on up.user_id = auth.uid()
  where s.id = 1
), base as (
  select l.id, l.url, l.slug, l.title, l.brand, l.model, l.storage_gb, l.condition, l.price_lkr,
         l.location_city, l.location_district, l.is_member, l.is_verified, l.shop_name,
         l.image_base, l.image_ids, l.posted_at, l.first_seen_at, l.view_count,
         l.pct_below_median, l.defect_severity, l.defect_reasons, l.soft_notes, l.is_locked, l.is_replica,
         m.median, m.p25, m.p75, m.sample_size, m.median - l.price_lkr as gap_lkr,
         (l.is_defective or l.is_locked)
           and public.severity_rank(coalesce(l.defect_severity, 'critical')) >= c.dmg_rank as damaged,
         c.deal_tiers, c.sus, c.dmg_tiers
  from public.listings l
  cross join cfg c
  left join public.listing_market m on m.listing_id = l.id
  where l.status = 'active' and not l.is_not_phone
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
       median, p25, p75, sample_size, gap_lkr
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
    select l.id, l.title, l.price_lkr, l.pct_below_median as pct, l.location_district,
           l.is_defective, l.is_locked, l.is_replica, l.defect_severity,
           l.shop_name, l.brand, l.model, l.storage_gb,
           l.defect_reasons, l.first_seen_at, l.posted_at, m.median - l.price_lkr as gap,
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
           uf.feed, ut.tier,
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
                               severity_rank(coalesce(up.deal_settings ->> 'damaged_min_severity', s.damaged_min_severity)) as dr) pp
    -- same routing as score_listings / my_feed, with this account's levels
    cross join lateral (select (f.is_defective or f.is_locked)
                               and severity_rank(coalesce(f.defect_severity, 'critical')) >= pp.dr as dmg) dd
    cross join lateral (select case when f.is_replica then null
                                    when dd.dmg then tier_for(f.pct, f.gap, pp.dmt)
                                    when f.pct > pp.sus then null
                                    else tier_for(f.pct, f.gap, pp.dt) end as tier) ut
    cross join lateral (select case when f.is_replica then 'none'
                                    when dd.dmg then case when ut.tier is null then 'none' else 'damaged' end
                                    when f.pct > pp.sus then 'suspicious'
                                    when ut.tier is null then 'none' else 'deals' end as feed) uf
    where dv.disabled_at is null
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
