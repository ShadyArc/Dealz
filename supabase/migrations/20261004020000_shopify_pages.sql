-- Shopify shops whose products.json is throttled for the reader's servers (HTTP 429): read their
-- product pages through the sitemap instead (shoppages.ts reads the variant list every Shopify
-- page carries). Same schedule and limits as the other page shops.
update public.shops set feed = 'pages', sitemap = v.sitemap, cursor = null, last_error = null, sitemap_read_at = null
from (values
  ('francium', 'https://www.francium.lk/sitemap.xml'),
  ('simplytek', 'https://www.simplytek.lk/sitemap.xml'),
  ('techsparrow', 'https://techsparrow.lk/sitemap.xml')
) as v(id, sitemap)
where shops.id = v.id;
