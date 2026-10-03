# Shop price coverage check (3 Oct 2026)

Before building the Shops tab: which shop websites can be read, and how many products appear in
two or more shops (a real comparison). Scripts: `tools/shop-coverage/` (read-only, robots.txt
respected, 3 s between requests). Matching was a rough name-based first pass, so real numbers
after proper matching will be higher.

## Shops

| Shop | How | Products | In stock |
|---|---|---|---|
| Celltronics | WooCommerce feed | 1,770 | 777 |
| SimplyTek | Shopify feed | 1,315 | 444 |
| Doctor Mobile | WooCommerce feed | 853 | 265 |
| Genius Mobile | WooCommerce feed | 552 | 264 |
| Dialcom | WooCommerce feed | 504 | 278 |
| Future World | WooCommerce feed | 394 | 242 |
| Apple Mall | WooCommerce feed | 254 | 161 |
| Luxury X | price-list pages (colour variants only, no storage) | 185 | 183 |
| iDealz | WooCommerce feed | 178 | 127 |
| Francium | Shopify feed | 164 | 123 |
| iStore | WooCommerce feed | 66 | 37 |
| iPlanet | WooCommerce feed | 65 | 36 |

Feed blocked by robots.txt (product pages / sitemap still allowed): X-Mobile, BuyZone, iSpot.
Blocked entirely (Cloudflare / 403): Life Mobile, Wasi, Takas, Present Solution, 37left.
Not checked yet: Singer, Abans, Softlogic (custom sites).

## Coverage (in-stock, accessories excluded)

| Category | Exact products (model + storage) | in 2+ shops | in 3+ | Model-level | in 2+ | in 3+ |
|---|---|---|---|---|---|---|
| Phones | 213 | 27 | 9 | 163 | 38 | 17 |
| Audio | 446 | 45 | 11 | 467 | 49 | 13 |
| Cameras / drones | 101 | 16 | 3 | 126 | 19 | 7 |
| Watches | 89 | 10 | 2 | 93 | 15 | 5 |
| Tablets | 90 | 2 | 0 | 75 | 7 | 2 |
| Laptops | 37 | 3 | 0 | 61 | 8 | 1 |
| Gaming | 27 | 2 | 0 | 40 | 2 | 0 |

Examples: AirPods 4 in 6 shops (Rs 42,900 – 56,000), Galaxy Buds 3 in 4 shops (26,900 – 44,900),
DJI Osmo Pocket 3 in 4 shops (133,990 – 163,999), Galaxy Watch Ultra 47mm in 3 shops.

## Takeaways

- Price gaps between shops are large (10–60 %), so the comparison is worth having.
- Many listings have no storage in the name (storage is a variant option); reading variants
  properly is needed for phones/tablets.
- Matching must handle spacing and naming differences ("Buds3" vs "Buds 3", "E-Sim", warranty
  versions) before the numbers are final.
- Thin categories (tablets, laptops, gaming) need more shops before they're shown.
