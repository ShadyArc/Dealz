-- Owner setting: which fault severity sends a phone to the Damaged tab (default 'major':
-- weak battery / button issues stay in Deals with a tag). Locks count at their own severity
-- (iCloud/MDM/FRP/blacklist critical, network lock major).
alter table public.app_settings add column damaged_min_severity text not null default 'major'
  check (damaged_min_severity in ('minor', 'major', 'critical'));

create function public.severity_rank(p text) returns int
language sql immutable set search_path = public as $$
  select case p when 'minor' then 1 when 'major' then 2 when 'critical' then 3 else 3 end;
$$;

create or replace function public.score_listings() returns jsonb
language plpgsql set search_path = public as $$
declare s app_settings; v jsonb;
begin
  select * into s from app_settings where id = 1;

  with scored as (
    select l.id,
           case when l.price_lkr is null or st.median is null then null
                else round((st.median - l.price_lkr)::numeric / st.median * 100, 1) end as pct,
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
    select id, pct,
           case
             when pct is null or excluded then 'none'
             when damaged then case when tier_for(pct, s.damaged_tiers) is null then 'none' else 'damaged' end
             when pct > s.suspicious_cutoff_pct then 'suspicious'
             when tier_for(pct, s.deal_tiers) is null then 'none'
             else 'deals'
           end as feed,
           case
             when pct is null or excluded then null
             when damaged then tier_for(pct, s.damaged_tiers)
             when pct > s.suspicious_cutoff_pct then null
             else tier_for(pct, s.deal_tiers)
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
