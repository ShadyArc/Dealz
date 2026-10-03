-- M5: push alerts for new deals and price drops, sent through Expo's push service with pg_net.
-- Every 2 minutes (odd minutes, so it never overlaps refresh_pricing): re-score ads against the
-- current market stats, then alert each registered device about ads it hasn't been told about.
-- Preferences are app-wide (app_settings.notification_prefs): one owner, any number of their phones.

alter table public.devices
  add column disabled_at timestamptz,   -- Expo said the app was uninstalled / token expired
  add column last_error text,
  add column last_test_at timestamptz;

-- One row per request to Expo; tickets come back in message order, so we keep the device order.
create table public.push_batches (
  request_id bigint primary key,
  sent_at timestamptz not null default now(),
  device_ids uuid[] not null,
  checked_at timestamptz
);
alter table public.push_batches enable row level security;   -- no policies: server only

-- Re-registering (app start) brings a device back. Only Expo push tokens are accepted.
create or replace function public.register_device(p_token text, p_prefs jsonb default null)
returns uuid
language sql
security definer
set search_path = public
as $$
  insert into public.devices (expo_push_token, prefs)
  select p_token, coalesce(p_prefs, '{}')
  where p_token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,}\]$'
  on conflict (expo_push_token) do update
    set last_seen_at = now(), disabled_at = null, last_error = null,
        prefs = coalesce(p_prefs, public.devices.prefs)
  returning id;
$$;

create function public.push_send(p_messages jsonb, p_devices uuid[]) returns void
language sql security definer set search_path = public, net as $$
  insert into public.push_batches (request_id, device_ids)
  select net.http_post(
    url := 'https://exp.host/--/api/v2/push/send',
    headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb,
    body := p_messages,
    timeout_milliseconds := 10000), p_devices;
$$;

-- Read Expo's answers to earlier sends: mark uninstalled apps, keep the last error for debugging.
create function public.push_check_tickets() returns int
language plpgsql security definer set search_path = public, net as $$
declare b record; t jsonb; i int; n int := 0;
begin
  for b in
    select pb.request_id, pb.device_ids, r.status_code, r.content, r.error_msg
    from push_batches pb join net._http_response r on r.id = pb.request_id
    where pb.checked_at is null
  loop
    if b.status_code = 200 and jsonb_typeof(b.content::jsonb -> 'data') = 'array' then
      for i in 0 .. jsonb_array_length(b.content::jsonb -> 'data') - 1 loop
        t := b.content::jsonb -> 'data' -> i;
        if t ->> 'status' = 'error' then
          update devices
          set last_error = left(t ->> 'message', 300),
              disabled_at = case when t -> 'details' ->> 'error' = 'DeviceNotRegistered' then now() else disabled_at end
          where id = b.device_ids[i + 1];
          n := n + 1;
        end if;
      end loop;
    else
      update devices set last_error = left(coalesce(b.error_msg, b.content, 'HTTP ' || b.status_code), 300)
      where id = any (b.device_ids);
      n := n + 1;
    end if;
    update push_batches set checked_at = now() where request_id = b.request_id;
  end loop;
  -- no answer within an hour (pg_net keeps responses for a few hours): stop looking
  update push_batches set checked_at = now() where checked_at is null and sent_at < now() - interval '1 hour';
  return n;
end $$;

create function public.push_rs(p numeric) returns text
language sql immutable as $$ select 'Rs ' || to_char(p, 'FM999,999,999') $$;

-- Title/body for one ad. kind: 'deal' (new ad) or 'drop:<price>' (price cut).
create function public.push_text(p_kind text, p_feed text, p_tier text, p_title text, p_price int,
  p_prev int, p_pct numeric, p_gap numeric, p_district text, p_reasons text[]) returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_build_object(
    'title',
      case
        when p_kind like 'drop:%' then 'Price drop: ' || push_rs(p_prev) || ' → ' || push_rs(p_price)
        else coalesce(case p_feed when 'deals' then p_tier when 'suspicious' then 'Suspicious' else 'Damaged' end, 'Deal')
             || ' · ' || push_rs(p_price) || ' · ' || round(p_pct) || '% below'
      end,
    'body',
      left(p_title, 80)
      || coalesce(' · ' || p_district, '')
      || case
           when p_kind like 'drop:%' then ' · now ' || round(p_pct) || '% below market'
           when p_feed = 'damaged' then coalesce(' · ' || p_reasons[1], '')
           when p_gap > 0 then ' · ' || push_rs(p_gap) || ' under market'
           else ''
         end
      || case when p_feed = 'suspicious' then '. Check it carefully.' else '' end);
$$;

create function public.notify_deals() returns jsonb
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
  select dv.id as device_id, dv.expo_push_token as token, k.*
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

-- "Send test alert" in the app: only to a registered phone, at most once a minute.
create function public.send_test_push(p_token text) returns text
language plpgsql security definer set search_path = public as $$
declare dv devices; a record;
begin
  select * into dv from devices where expo_push_token = p_token;
  if dv.id is null then return 'not registered'; end if;
  if dv.last_test_at > now() - interval '1 minute' then return 'wait a minute'; end if;
  update devices set last_test_at = now(), disabled_at = null where id = dv.id;
  select l.id, l.title, l.price_lkr, l.tier, l.pct_below_median as pct, l.location_district into a
  from listings l where l.status = 'active' and l.feed = 'deals' order by l.first_seen_at desc limit 1;
  perform push_send(jsonb_build_array(jsonb_build_object(
    'to', p_token,
    'title', 'Alerts are working',
    'body', case when a.id is null then 'You''ll get a ping when a new deal shows up.'
                 else 'Latest deal: ' || left(a.title, 60) || ' · ' || push_rs(a.price_lkr) || ' · ' || round(a.pct) || '% below' end,
    'data', case when a.id is null then '{}'::jsonb else jsonb_build_object('id', a.id) end,
    'channelId', 'deals', 'sound', 'default', 'priority', 'high')), array[dv.id]);
  return 'sent';
end $$;

-- Lets the app show whether this phone is registered and if Expo reported a problem.
create function public.device_status(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('registered', true, 'disabled', disabled_at is not null, 'last_error', last_error,
    'alerts_24h', (select count(*) from notifications_sent ns where ns.device_id = d.id and ns.sent_at > now() - interval '24 hours'))
  from devices d where expo_push_token = p_token;
$$;

do $$
declare f text;
begin
  foreach f in array array['push_send(jsonb, uuid[])', 'push_check_tickets()', 'notify_deals()']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array['send_test_push(text)', 'device_status(text)']
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

select cron.schedule('notify-deals', '1-59/2 * * * *', $$ select public.score_listings(); select public.notify_deals(); $$);
