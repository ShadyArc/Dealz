-- location_options: tell district totals apart from "town not known yet" rows.
--   level 'district' = whole district; level 'town' with town null = town not known yet
create or replace view public.location_options with (security_invoker = true) as
select location_district as district,
       location_city as town,
       count(*) as ads,
       count(*) filter (where feed = 'deals') as deals,
       case when grouping(location_city) = 1 then 'district' else 'town' end as level
from public.listings
where status = 'active' and location_district is not null
group by grouping sets ((location_district), (location_district, location_city))
order by location_district, location_city nulls first;
