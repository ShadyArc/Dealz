-- Push alerts: a shop reposting the same phone at the same price alerts once (per 7 days).

create or replace function public.notify_deals() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s app_settings;
  p jsonb;
  v_min numeric;
  v_districts jsonb;
  d record;
  msgs jsonb := '[]';
  devs uuid[] := '{}';
  v_devices int := 0;
  v_ads int := 0;
  v_rows jsonb;
begin
  perform push_check_tickets();
  select * into s from app_settings where id = 1;
  p := s.notification_prefs;
  if not coalesce((p ->> 'enabled')::boolean, true) then
    return '{"enabled": false}';
  end if;
  -- lowest deal level to alert for, as its % (levels are ordered by %)
  v_min := coalesce((select (t ->> 'minPct')::numeric from jsonb_array_elements(s.deal_tiers) t
                     where t ->> 'name' = p ->> 'minTier'), 0);
  v_districts := coalesce(p -> 'districts', '[]');

  -- (device, ad) pairs to alert, kept as jsonb so the function can run twice in one transaction
  with recent as (
    select id from listings where first_seen_at > now() - interval '6 hours'
    union
    select listing_id from price_history where seen_at > now() - interval '6 hours'
  ), cand as (
    select l.id, l.title, l.price_lkr, l.feed, l.tier, l.pct_below_median as pct, l.location_district,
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
      and (l.first_seen_at > now() - interval '6 hours' or h.changed_at > now() - interval '6 hours')
      and (   (l.feed = 'deals'
               and coalesce((select (t ->> 'minPct')::numeric from jsonb_array_elements(s.deal_tiers) t
                             where t ->> 'name' = l.tier), 0) >= v_min)
           or (l.feed = 'suspicious' and coalesce((p ->> 'includeSuspicious')::boolean, false))
           or (l.feed = 'damaged' and coalesce((p ->> 'includeDamaged')::boolean, false)))
      and (jsonb_array_length(v_districts) = 0 or v_districts ? l.location_district)
      and (p ->> 'maxPrice' is null or l.price_lkr <= (p ->> 'maxPrice')::numeric)
  ), kinded as (
    select c.*,
           case
             when c.prev_price > c.price_lkr and c.changed_at > now() - interval '6 hours'
                  and coalesce((p ->> 'priceDrops')::boolean, true) then 'drop:' || c.price_lkr
             -- new ad: first seen recently and posted recently (not an old ad the full crawl found)
             when c.first_seen_at > now() - interval '6 hours' and c.posted_at > now() - interval '2 days' then 'deal'
           end as kind
    from cand c
  )
  select coalesce(jsonb_agg(x), '[]') into v_rows from (
  -- shops repost the same phone at the same price: one alert per shop + phone + price
  select distinct on (dv.id, coalesce(k.shop_name || '|' || k.brand || '|' || k.model || '|' || k.storage_gb || '|' || k.price_lkr, k.id))
         dv.id as device_id, dv.expo_push_token as token, k.*
  from kinded k
  cross join devices dv
  where k.kind is not null
    and dv.disabled_at is null
    -- a newly added phone gets new ads from now on, not the backlog
    and greatest(k.first_seen_at, coalesce(k.changed_at, k.first_seen_at)) > dv.created_at - interval '1 hour'
    and not exists (select 1 from notifications_sent ns
                    where ns.listing_id = k.id and ns.device_id = dv.id and ns.kind = k.kind)
    -- the price was cut before this phone's deal alert went out: that alert already had the new price
    and not (k.kind like 'drop:%' and exists (select 1 from notifications_sent ns
             where ns.listing_id = k.id and ns.device_id = dv.id and ns.sent_at > k.changed_at))
    and not (k.shop_name is not null and exists (
             select 1 from notifications_sent ns join listings o on o.id = ns.listing_id
             where ns.device_id = dv.id and ns.sent_at > now() - interval '7 days' and o.id <> k.id
               and o.shop_name = k.shop_name and o.brand = k.brand and o.model = k.model
               and o.storage_gb is not distinct from k.storage_gb and o.price_lkr = k.price_lkr))
  order by dv.id, coalesce(k.shop_name || '|' || k.brand || '|' || k.model || '|' || k.storage_gb || '|' || k.price_lkr, k.id), k.first_seen_at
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
