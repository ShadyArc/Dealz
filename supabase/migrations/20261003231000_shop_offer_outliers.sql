-- Ignore a shop's offer that is under 45% of the highest in-stock price for the same product:
-- a brand-new item that cheap is a typo, a deposit or a different item (e.g. a Pixel 7 at Rs 10,700).
create or replace view public.shop_offers with (security_invoker = true) as
select key, shop_id, shop_name, website, phone, whatsapp, price_lkr, in_stock, url, note, title, category, brand, storage_gb, image,
  price_changed_at, seen_at
from (
  select o.*, max(o.price_lkr) filter (where o.in_stock) over (partition by o.key) as top
  from (
    select distinct on (i.key, i.shop_id)
      i.key, i.shop_id, s.name as shop_name, s.website, s.phone, s.whatsapp,
      i.price_lkr, i.in_stock, i.url, i.note, i.title, i.category, i.brand, i.storage_gb, i.image,
      i.price_changed_at, i.seen_at
    from public.shop_items i
    join public.shops s on s.id = i.shop_id and s.enabled
    where i.key is not null and i.seen_at > now() - interval '3 days'
    order by i.key, i.shop_id, i.in_stock desc, i.price_lkr
  ) o
) x
where not (in_stock and price_lkr < 0.45 * top);
