-- Supabase security advisor (6 Oct):
--  * rls_disabled_in_public (critical): the scratch table _market_before (old market prices kept for a
--    before/after comparison) had no RLS, so the public API key could read and change it. Locked:
--    RLS on, no policies, no grants to the app roles.
--  * function_search_path_mutable: three helpers that only use built-in functions get a fixed,
--    empty search_path.
alter table public._market_before enable row level security;
revoke all on public._market_before from anon, authenticated;

alter function public.push_rs(numeric) set search_path = '';
alter function public.llm_text_md5(text, text) set search_path = '';
alter function public.shop_ai_input(text, text) set search_path = '';
