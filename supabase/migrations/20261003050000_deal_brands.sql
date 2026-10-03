-- Brand picker data for the app's filter sheet: brands with current deals.
create view public.deal_brands with (security_invoker = true) as
select l.brand, max(p.brand_label) as brand_label, count(*) as deals
from public.listings l
join public.products p on p.id = l.product_id
where l.status = 'active' and l.feed = 'deals' and l.brand is not null
group by l.brand
order by count(*) desc;
