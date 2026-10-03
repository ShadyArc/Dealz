-- Search across every active phone ad (not only the deal feeds), with the used market it is
-- compared with. Same columns as deal_feed so the app renders both with one card.
create view public.listing_search with (security_invoker = true) as
select l.id, l.url, l.slug, l.title, l.brand, l.model, l.storage_gb, l.condition, l.price_lkr,
       l.location_city, l.location_district, l.is_member, l.is_verified, l.shop_name,
       l.image_base, l.image_ids, l.posted_at, l.first_seen_at, l.view_count,
       coalesce(l.feed, 'none') as feed, l.tier, l.pct_below_median, l.defect_severity, l.defect_reasons,
       l.soft_notes, l.is_locked, m.median, m.p25, m.p75, m.sample_size
from public.listings l
left join public.listing_market m on m.listing_id = l.id
where l.status = 'active' and not l.is_not_phone;
