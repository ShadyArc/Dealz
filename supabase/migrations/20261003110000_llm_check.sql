-- M6: Gemini (free tier) reads the title + description of ads that matter: everything in a
-- feed, and anything priced 5%+ under market (a keyword false positive may be hiding a deal).
-- Its verdict replaces the keyword one for that exact text; a changed description is re-checked.
-- One request per minute, up to 10 ads each; app_settings.llm_daily_cap = requests per 24 h.

alter table public.listings
  add column llm_desc_md5 text,          -- text the current verdict is for
  add column llm_result jsonb,           -- raw verdict (faults, notes, flags)
  add column llm_claimed_at timestamptz, -- picked by a running check
  add column llm_attempts int not null default 0;

alter table public.app_settings
  add column llm_model text not null default 'gemini-3.1-flash-lite';
-- off until the GEMINI_API_KEY secret is set and a test call works
update public.app_settings set llm_enabled = false where id = 1;

create table public.llm_calls (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  ads int not null,
  checked int not null,
  status int,
  error text,
  usage jsonb,
  ms int
);
alter table public.llm_calls enable row level security;
create policy "read llm calls" on public.llm_calls for select to anon, authenticated using (true);

create function public.llm_text_md5(p_title text, p_description text) returns text
language sql immutable as $$ select md5(coalesce(p_title, '') || chr(10) || coalesce(p_description, '')) $$;

-- Next batch, or null when off / over the daily cap / backing off after errors.
create function public.llm_next(p_limit int) returns jsonb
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
    returning l.id, l.title, l.description, l.condition, l.price_lkr
  )
  select jsonb_build_object('model', s.llm_model, 'ads', coalesce(jsonb_agg(to_jsonb(c)), '[]')) into v from claimed c;
  return v;
end $$;

create function public.llm_apply(p_rows jsonb) returns int
language plpgsql set search_path = public as $$
declare n int;
begin
  update listings l set
    is_defective = r.is_defective, is_locked = r.is_locked, is_replica = r.is_replica, is_not_phone = r.is_not_phone,
    defect_severity = r.defect_severity, defect_reasons = coalesce(r.defect_reasons, '{}'), soft_notes = coalesce(r.soft_notes, '{}'),
    llm_result = r.llm_result, llm_checked_at = now(), llm_desc_md5 = llm_text_md5(l.title, l.description),
    llm_claimed_at = null, llm_attempts = 0
  from jsonb_to_recordset(p_rows) as r(id text, is_defective boolean, is_locked boolean, is_replica boolean,
    is_not_phone boolean, defect_severity text, defect_reasons text[], soft_notes text[], llm_result jsonb)
  where l.id = r.id;
  get diagnostics n = row_count;
  return n;
end $$;

create function public.llm_log(p_ads int, p_checked int, p_status int, p_error text, p_usage jsonb, p_ms int) returns void
language sql set search_path = public as $$
  insert into llm_calls (ads, checked, status, error, usage, ms) values (p_ads, p_checked, p_status, p_error, p_usage, p_ms);
$$;

-- Ad page re-read: keep the AI verdict while the title + description are unchanged.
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
  update listings set product_id = product_for(brand, r.brand_label, model, r.model_label, storage_gb, condition)
  where id = r.id;

  if v_old is distinct from r.price_lkr then
    insert into price_history (listing_id, price_lkr) values (r.id, r.price_lkr) on conflict do nothing;
  end if;
  update scrape_runs set pages = pages + 1, ads_seen = ads_seen + 1 where id = p_run_id;
end $$;

create function public.llm_invoke() returns bigint
language sql security definer set search_path = public, vault, net as $$
  select net.http_post(
    url := 'https://erhrfqcbgjjepxiuupdj.supabase.co/functions/v1/llm-check',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-crawl-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'crawl_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000);
$$;

do $$
declare f text;
begin
  foreach f in array array['llm_next(int)', 'llm_apply(jsonb)', 'llm_log(int, int, int, text, jsonb, int)',
                           'llm_invoke()', 'ingest_detail(bigint, jsonb)']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

select cron.schedule('llm-check', '* * * * *', $$
  select public.llm_invoke() where (select llm_enabled from public.app_settings where id = 1);
$$);

-- Alerts wait for the AI check (max 15 min).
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
      -- and for the AI check of it (M6), up to 15 minutes
      and (not s.llm_enabled or l.llm_desc_md5 = llm_text_md5(l.title, l.description) or l.llm_attempts >= 3
           or l.detail_fetched_at < now() - interval '15 minutes')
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
