-- ikman Deals: initial schema (plan section 4).
-- Seller names and phone numbers are intentionally NOT stored anywhere.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Categories (phones now; laptops etc. later)
create table public.categories (
  id int primary key,               -- ikman category id (2003 = Mobile Phones)
  slug text not null unique,        -- ikman slug used in URLs
  name text not null,
  enabled boolean not null default true
);
insert into public.categories (id, slug, name) values (2003, 'mobile-phones', 'Mobile Phones');

-- Canonical products: one row per (brand, model, storage, condition class)
create table public.products (
  id bigint generated always as identity primary key,
  category_id int not null references public.categories(id),
  brand text not null,              -- ikman brand key, e.g. 'apple'
  brand_label text,
  model text not null,              -- canonical model key, e.g. 'iphone-13-pro'
  model_label text,
  storage_gb int not null,
  condition_class text not null check (condition_class in ('new', 'used')),
  aliases text[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (category_id, brand, model, storage_gb, condition_class)
);

create table public.listings (
  id text primary key,              -- ikman ad id
  slug text not null,
  url text not null,
  category_id int not null references public.categories(id),
  title text not null,
  brand text,
  model text,
  storage_gb int,
  ram_gb numeric,
  condition text check (condition in ('new', 'used', 'refurbished', 'unknown')),
  price_lkr int,
  price_raw text,
  location_city text,
  location_district text,
  is_member boolean,
  is_auth_dealer boolean,
  is_verified boolean,
  is_featured boolean,
  is_top_ad boolean,
  shop_name text,                   -- member shop (business) name only
  ad_type text not null default 'for_sale',
  details text,                     -- attribute chips from the list page
  image_base text,
  image_ids text[] not null default '{}',
  description text,                 -- filled when the ad page is fetched
  attrs jsonb,                      -- structured fields from the ad page
  posted_at timestamptz,
  deactivates_at timestamptz,
  view_count int,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  detail_fetched_at timestamptz,
  status text not null default 'active' check (status in ('active', 'removed')),
  missed_polls int not null default 0,
  product_id bigint references public.products(id),
  -- classification
  is_defective boolean not null default false,
  is_locked boolean not null default false,
  is_replica boolean not null default false,
  is_not_phone boolean not null default false,
  defect_severity text check (defect_severity in ('minor', 'major', 'critical')),
  defect_reasons text[] not null default '{}',
  soft_notes text[] not null default '{}',
  llm_checked_at timestamptz,
  -- scoring
  feed text check (feed in ('deals', 'suspicious', 'damaged', 'none')),
  tier text,
  pct_below_median numeric,
  scored_at timestamptz
);
create index listings_product_idx on public.listings (product_id) where status = 'active';
create index listings_feed_idx on public.listings (feed, pct_below_median desc) where status = 'active';
create index listings_first_seen_idx on public.listings (first_seen_at desc);
create index listings_brand_model_idx on public.listings (brand, model);

create table public.price_stats (
  product_id bigint primary key references public.products(id) on delete cascade,
  computed_at timestamptz not null default now(),
  sample_size int not null,
  median int not null,
  p25 int not null,
  p75 int not null,
  trimmed_mean int not null
);

create table public.price_history (
  listing_id text not null references public.listings(id) on delete cascade,
  seen_at timestamptz not null default now(),
  price_lkr int,
  primary key (listing_id, seen_at)
);

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  expo_push_token text not null unique,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  prefs jsonb not null default '{}'
);

create table public.notifications_sent (
  listing_id text not null references public.listings(id) on delete cascade,
  device_id uuid not null references public.devices(id) on delete cascade,
  sent_at timestamptz not null default now(),
  kind text not null default 'deal',
  primary key (listing_id, device_id, kind)
);

-- Single-row settings for the personal build (plan 10b). Read by the scraper every run.
create table public.app_settings (
  id int primary key default 1 check (id = 1),
  deal_tiers jsonb not null default '[{"name":"Deal","minPct":10},{"name":"Great","minPct":20},{"name":"AAA","minPct":30}]',
  suspicious_cutoff_pct numeric not null default 45,
  damaged_tiers jsonb not null default '[{"name":"Slightly low","minPct":10},{"name":"Low","minPct":30},{"name":"Very low","minPct":50}]',
  show_locked boolean not null default false,
  min_sample_size int not null default 5,
  poll_interval_minutes int not null default 5 check (poll_interval_minutes >= 1),
  scanning_paused boolean not null default false,
  last_poll_at timestamptz,
  notification_prefs jsonb not null default '{"enabled":true,"minTier":"Deal","watchlist":[],"maxPrice":null,"quietHours":null,"includeSuspicious":false,"includeDamaged":false,"priceDrops":true}',
  feed_defaults jsonb not null default '{"sort":"best","category":"mobile-phones","hideOlderThanDays":null,"showMembers":true}',
  llm_enabled boolean not null default true,
  llm_daily_cap int not null default 200,
  appearance jsonb not null default '{"theme":"system","density":"comfortable","accent":"default"}',
  updated_at timestamptz not null default now()
);
insert into public.app_settings (id) values (1);

-- Scraper run log / health
create table public.scrape_runs (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('poll', 'backfill', 'details', 'stats')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  pages int not null default 0,
  ads_seen int not null default 0,
  ads_new int not null default 0,
  deals_found int not null default 0,
  errors int not null default 0,
  note text
);

-- Model alias / review queue for titles that didn't map to the taxonomy
create table public.unmatched_titles (
  title text primary key,
  first_seen_at timestamptz not null default now(),
  seen_count int not null default 1,
  mapped_brand text,
  mapped_model text
);

-- What the app reads
create view public.deal_feed with (security_invoker = true) as
select l.id, l.url, l.slug, l.title, l.brand, l.model, l.storage_gb, l.condition, l.price_lkr,
       l.location_city, l.location_district, l.is_member, l.is_verified, l.shop_name,
       l.image_base, l.image_ids, l.posted_at, l.first_seen_at, l.view_count,
       l.feed, l.tier, l.pct_below_median, l.defect_severity, l.defect_reasons, l.soft_notes, l.is_locked,
       s.median, s.p25, s.p75, s.sample_size
from public.listings l
left join public.price_stats s on s.product_id = l.product_id
where l.status = 'active' and l.feed in ('deals', 'suspicious', 'damaged');

-- Row level security: the app uses the anon/publishable key.
-- Personal build: anon may read listing data and read/update settings, register devices.
-- The scraper uses the service-role key (bypasses RLS) from GitHub/Supabase secrets only.
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.listings enable row level security;
alter table public.price_stats enable row level security;
alter table public.price_history enable row level security;
alter table public.devices enable row level security;
alter table public.notifications_sent enable row level security;
alter table public.app_settings enable row level security;
alter table public.scrape_runs enable row level security;
alter table public.unmatched_titles enable row level security;

create policy "read categories" on public.categories for select to anon, authenticated using (true);
create policy "read products" on public.products for select to anon, authenticated using (true);
create policy "read listings" on public.listings for select to anon, authenticated using (true);
create policy "read stats" on public.price_stats for select to anon, authenticated using (true);
create policy "read history" on public.price_history for select to anon, authenticated using (true);
create policy "read runs" on public.scrape_runs for select to anon, authenticated using (true);
create policy "read settings" on public.app_settings for select to anon, authenticated using (true);
create policy "update settings" on public.app_settings for update to anon, authenticated using (true) with check (true);

-- Devices register / refresh through a function so anon never reads other tokens.
create function public.register_device(p_token text, p_prefs jsonb default null)
returns uuid
language sql
security definer
set search_path = public
as $$
  insert into public.devices (expo_push_token, prefs)
  values (p_token, coalesce(p_prefs, '{}'))
  on conflict (expo_push_token) do update
    set last_seen_at = now(), prefs = coalesce(p_prefs, public.devices.prefs)
  returning id;
$$;
revoke all on function public.register_device(text, jsonb) from public;
grant execute on function public.register_device(text, jsonb) to anon, authenticated;
