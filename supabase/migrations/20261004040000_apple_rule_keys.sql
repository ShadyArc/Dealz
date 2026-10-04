-- Apple tablets and laptops get their key from a rule (shops.ts appleKey: line, size, chip,
-- WiFi/Cellular, storage), which names them more consistently than the AI does. Like phones,
-- a rule key wins over the AI's, and those names aren't sent to the AI.

create or replace view public.shop_items_matched with (security_invoker = true) as
select i.*, coalesce(a.to_key, m.k) as match_key, m.t as match_title
from public.shop_items i
left join public.shop_item_overrides o on o.shop_id = i.shop_id and o.ext_id = i.ext_id
cross join lateral (
  select (i.key is not null and (i.category = 'phone' or i.key ~ '^(tablet|laptop):apple/')) as rule_wins
) r
cross join lateral (
  select
    case
      when o.shop_id is not null then o.key
      when i.ai_key is null or r.rule_wins then i.key
      when i.ai_key = '' then null
      else i.ai_key
    end as k,
    case
      when o.shop_id is not null or i.ai_key is null or i.ai_key = '' or r.rule_wins then i.title
      else coalesce(i.ai_title, i.title)
    end as t
) m
left join public.shop_key_aliases a on a.from_key = m.k;

create or replace function public.shop_ai_next(p_limit int) returns table (hash text, name text, attrs text)
language sql security definer set search_path = public as $$
  select h, min(i.name), min(i.attrs)
  from (select md5(shop_ai_input(i.name, i.attrs)) as h, i.* from shop_items i) i
  where i.category is not null and (i.category <> 'phone' or i.key is null)
    and not coalesce(i.key ~ '^(tablet|laptop):apple/', false)
    and i.seen_at > now() - interval '9 days'
    and not exists (select 1 from shop_ai_names n where n.hash = i.h)
  group by h
  order by bool_or(i.in_stock) desc, min(case i.category when 'phone' then 0 when 'tablet' then 1 else 2 end), count(*) desc
  limit p_limit;
$$;
