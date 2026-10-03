-- Deal levels need a percentage AND a minimum rupee saving (owner decision): a cheap phone
-- 15% under market by Rs 3,000 isn't a deal; an expensive one still needs a fair %.
-- Tiers are [{"name","minPct","minRs"}]; minRs is optional (0 when absent, e.g. damaged tiers).
-- An ad gets the highest tier whose two minimums it meets.

create function public.tier_for(p_pct numeric, p_gap numeric, p_tiers jsonb) returns text
language sql immutable set search_path = public as $$
  select t->>'name' from jsonb_array_elements(p_tiers) t
  where p_pct >= (t->>'minPct')::numeric and coalesce(p_gap, 0) >= coalesce((t->>'minRs')::numeric, 0)
  order by (t->>'minPct')::numeric desc
  limit 1;
$$;

alter table public.app_settings alter column deal_tiers set default
  '[{"name":"Deal","minPct":10,"minRs":5000},{"name":"Great","minPct":20,"minRs":10000},{"name":"AAA","minPct":30,"minRs":20000}]';

update public.app_settings
set deal_tiers = (
  select jsonb_agg(t || jsonb_build_object('minRs', coalesce((t->>'minRs')::int,
           case t->>'name' when 'Deal' then 5000 when 'Great' then 10000 when 'AAA' then 20000 else 0 end)))
  from jsonb_array_elements(deal_tiers) t)
where id = 1;

create or replace function public.score_listings() returns jsonb
language plpgsql set search_path = public as $$
declare s app_settings; v jsonb;
begin
  select * into s from app_settings where id = 1;

  with scored as (
    select l.id,
           case when l.price_lkr is null or st.median is null then null
                else round((st.median - l.price_lkr)::numeric / st.median * 100, 1) end as pct,
           st.median - l.price_lkr as gap,
           l.is_replica or l.is_not_phone as excluded,
           -- faults below the owner's threshold stay in the normal feeds (the app tags them)
           (l.is_defective or l.is_locked)
             and severity_rank(coalesce(l.defect_severity, 'critical')) >= severity_rank(s.damaged_min_severity) as damaged
    from listings l
    left join products p on p.id = l.product_id
    left join products pu on pu.category_id = p.category_id and pu.brand = p.brand and pu.model = p.model
      and pu.storage_gb = p.storage_gb and pu.condition_class = 'used'
    left join price_stats st on st.product_id = pu.id and st.sample_size > 0
    where l.status = 'active'
  ), routed as (
    select id, pct, gap,
           case
             when pct is null or excluded then 'none'
             when damaged then case when tier_for(pct, gap, s.damaged_tiers) is null then 'none' else 'damaged' end
             when pct > s.suspicious_cutoff_pct then 'suspicious'
             when tier_for(pct, gap, s.deal_tiers) is null then 'none'
             else 'deals'
           end as feed,
           case
             when pct is null or excluded then null
             when damaged then tier_for(pct, gap, s.damaged_tiers)
             when pct > s.suspicious_cutoff_pct then null
             else tier_for(pct, gap, s.deal_tiers)
           end as tier
    from scored
  ), changed as (
    update listings l set feed = r.feed, tier = r.tier, pct_below_median = r.pct, scored_at = now()
    from routed r
    where l.id = r.id
      and (l.feed, l.tier, l.pct_below_median) is distinct from (r.feed, r.tier, r.pct)
    returning l.feed
  )
  select jsonb_build_object('changed', count(*)) into v from changed;

  -- removed ads leave every feed
  update listings set feed = null, tier = null where status = 'removed' and feed is not null;

  return v || coalesce((select jsonb_object_agg(coalesce(feed, 'unscored'), n)
               from (select feed, count(*) n from listings where status = 'active' group by feed) x), '{}');
end $$;

select public.refresh_pricing();
