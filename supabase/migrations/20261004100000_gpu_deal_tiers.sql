-- Graphics card deal levels. The phone levels need Rs 5,000 / 10,000 / 20,000 off, but half the used
-- cards on ikman cost under Rs 15,000, so almost none could ever be a deal. Cards get their own
-- levels: same percentages, smaller rupee minimums. Used by the feeds (my_feed), the stored scoring
-- (score_listings) and alerts (notify_deals). An account can override them in deal_settings.gpu_deal_tiers.

alter table public.app_settings add column gpu_deal_tiers jsonb not null default
  '[{"name":"Deal","minRs":2000,"minPct":10},{"name":"Great","minRs":4000,"minPct":20},{"name":"AAA","minRs":8000,"minPct":30}]';

create or replace view public.my_feed with (security_invoker = true) as
with cfg as (
  select coalesce(up.deal_settings -> 'deal_tiers', s.deal_tiers) as deal_tiers,
         coalesce(up.deal_settings -> 'gpu_deal_tiers', s.gpu_deal_tiers) as gpu_deal_tiers,
         coalesce((up.deal_settings ->> 'suspicious_cutoff_pct')::numeric, s.suspicious_cutoff_pct) as sus,
         coalesce(up.deal_settings -> 'damaged_tiers', s.damaged_tiers) as dmg_tiers,
         severity_rank(coalesce(up.deal_settings ->> 'damaged_min_severity', s.damaged_min_severity)) as dmg_rank,
         coalesce(up.deal_settings ->> 'price_basis', s.price_basis) as basis
  from public.app_settings s
  left join public.user_prefs up on up.user_id = auth.uid()
  where s.id = 1
), priced as (
  -- the price deals are compared with: lowest working price or the typical (median) price
  -- market stats joined directly (not through listing_market, which would read listings a second time)
  select l.*, m.median as typical_median, m.low_price, m.p25, m.p75, m.sample_size,
         case when c.basis = 'low' and m.low_price is not null then m.low_price else m.median end as bm,
         case when l.category_id = 9021 then c.gpu_deal_tiers else c.deal_tiers end as deal_tiers,
         c.sus, c.dmg_tiers, c.dmg_rank
  from public.listings l
  cross join cfg c
  left join public.products p on p.id = l.product_id
  left join public.products pu on pu.category_id = p.category_id and pu.brand = p.brand and pu.model = p.model
    and pu.storage_gb = p.storage_gb and pu.condition_class = 'used'
  left join public.price_stats m on m.product_id = pu.id and m.sample_size > 0
  where l.status = 'active' and not l.is_not_phone
), base as (
  select l.id, l.url, l.slug, l.title, l.brand, l.model, l.storage_gb, l.condition, l.price_lkr,
         l.location_city, l.location_district, l.is_member, l.is_verified, l.shop_name,
         l.image_base, l.image_ids, l.posted_at, l.first_seen_at, l.view_count,
         case when l.bm is null or l.price_lkr is null then null
              else round((l.bm - l.price_lkr)::numeric / l.bm * 100, 1) end as pct_below_median,
         l.defect_severity, l.defect_reasons, l.soft_notes, l.is_locked, l.is_replica,
         l.bm as median, l.p25, l.p75, l.sample_size, l.bm - l.price_lkr as gap_lkr,
         (l.is_defective or l.is_locked)
           and public.severity_rank(coalesce(l.defect_severity, 'critical')) >= l.dmg_rank as damaged,
         l.deal_tiers, l.sus, l.dmg_tiers, l.typical_median, l.low_price, l.category_id
  from priced l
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
       median, p25, p75, sample_size, gap_lkr, typical_median, low_price, category_id
from tiered;

-- score_listings / notify_deals: pick the levels by category (patched in place, the rest unchanged)
do $$
declare d text;
begin
  d := pg_get_functiondef('public.score_listings()'::regprocedure);
  d := replace(d, 'l.is_replica or l.is_not_phone as excluded,',
                  'l.is_replica or l.is_not_phone as excluded, l.category_id,');
  d := replace(d, 'tier_for(pct, gap, s.deal_tiers)',
                  'tier_for(pct, gap, case when category_id = 9021 then s.gpu_deal_tiers else s.deal_tiers end)');
  assert d like '%s.gpu_deal_tiers%' and d like '%as excluded, l.category_id,%', 'score_listings patch did not apply';
  execute d;

  d := pg_get_functiondef('public.notify_deals()'::regprocedure);
  d := replace(d, 'coalesce(up.deal_settings -> ''deal_tiers'', s.deal_tiers) as dt,',
                  'case when f.category_id = 9021 then coalesce(up.deal_settings -> ''gpu_deal_tiers'', s.gpu_deal_tiers)
                                    else coalesce(up.deal_settings -> ''deal_tiers'', s.deal_tiers) end as dt,');
  assert d like '%s.gpu_deal_tiers%', 'notify_deals patch did not apply';
  execute d;
end $$;
