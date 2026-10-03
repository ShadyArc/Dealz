-- "Show number" lookups (seller-contact function). Holds only who looked and when, for the
-- rate limit (the function clears each user's rows older than a day); seller numbers are fetched live from ikman and never stored.
create table public.contact_lookups (
  user_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now()
);
create index contact_lookups_user_at on public.contact_lookups (user_id, at desc);
alter table public.contact_lookups enable row level security; -- no policies: service role only

