-- Fault check v2 (faults.ts: one fixed list of faults and locks for keywords and AI).
--   1. Ad checks come first: the shop matcher only uses AI calls when no ad is waiting, and both
--      count the same rolling 24 hours the ad check's cap uses (the shop matcher used the
--      calendar day, so the two together went past the cap and ads waited).
--   2. Ads in the feeds are checked again with the new list (free-text reasons from the old
--      check, replaced parts counted as damage, bypassed phones in Deals).

create function public.llm_waiting() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from listings l
    where l.status = 'active' and l.detail_fetched_at is not null
      and l.llm_desc_md5 is distinct from llm_text_md5(l.title, l.description)
      and l.llm_attempts < 3
      and (l.feed in ('deals', 'suspicious', 'damaged') or l.pct_below_median >= 5));
$$;
revoke all on function public.llm_waiting() from public, anon, authenticated;
grant execute on function public.llm_waiting() to service_role;

create or replace function public.shop_ai_budget() returns integer
language sql stable security definer set search_path = public as $$
  select case when llm_waiting() then 0 else greatest(0, (select llm_daily_cap from app_settings where id = 1) - 30
    - (select count(*)::int from llm_calls where at > now() - interval '24 hours')) end;
$$;

update listings set llm_desc_md5 = null, llm_attempts = 0
where status = 'active' and feed in ('deals', 'damaged', 'suspicious') and llm_desc_md5 is not null;
