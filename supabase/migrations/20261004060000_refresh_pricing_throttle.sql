-- The crawler calls refresh_pricing after every poll, on top of the 10-minute schedule. Each
-- recompute moves medians a little, which rewrites the score of every ad of those models. Now a
-- call within 5 minutes of the last recompute only scores (new ads still get their deal at once).
create or replace function public.refresh_pricing()
 returns jsonb
 language plpgsql
 set search_path to 'public'
 set work_mem to '32MB'
as $function$
declare v_run bigint; v_products int; v_scores jsonb;
begin
  if exists (select 1 from scrape_runs where kind = 'stats' and status = 'done' and finished_at > now() - interval '5 minutes') then
    return score_listings();
  end if;
  insert into scrape_runs (kind, status) values ('stats', 'running') returning id into v_run;
  v_products := recompute_price_stats();
  v_scores := score_listings();
  update scrape_runs set status = 'done', finished_at = now(), pages = v_products,
         deals_found = coalesce((v_scores->>'deals')::int, 0), note = v_scores::text
  where id = v_run;
  return jsonb_build_object('products_with_stats', v_products) || v_scores;
end $function$;
