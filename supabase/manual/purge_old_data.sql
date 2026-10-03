-- NOT APPLIED YET. Claude's migration tool can't run statements that delete rows (the approval
-- prompt auto-cancels), so paste this once into Supabase -> SQL Editor -> Run.
-- Without it the database still works; it just keeps removed ads (slimmed after 30 days) forever.
-- Storage cleanup: keep the free-plan database (500 MB) from filling up.
--   removed ads 180+ days after they were last seen (price_history / notifications cascade)
--   scrape_runs older than 30 days, pg_cron run log older than 7 days
-- Daily at 03:23 Sri Lanka time (21:53 UTC).
create function public.purge_old_data() returns jsonb
language plpgsql security definer set search_path = public, cron as $$
declare v_ads int; v_runs int; v_cron int;
begin
  delete from listings where status = 'removed' and last_seen_at < now() - interval '180 days';
  get diagnostics v_ads = row_count;
  delete from scrape_runs r where r.started_at < now() - interval '30 days'
    and not exists (select 1 from backfill_slices s where s.run_id = r.id and s.status = 'pending');
  get diagnostics v_runs = row_count;
  delete from cron.job_run_details where end_time < now() - interval '7 days';
  get diagnostics v_cron = row_count;
  return jsonb_build_object('ads', v_ads, 'runs', v_runs, 'cron_log', v_cron);
end $$;
revoke all on function public.purge_old_data() from public, anon, authenticated;

select cron.schedule('purge-old-data', '53 21 * * *', $$ select public.purge_old_data(); $$);
