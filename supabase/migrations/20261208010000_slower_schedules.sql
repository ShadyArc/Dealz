-- Slower background jobs (8 Dec): with yesterday's lighter scoring and pricing the app was fast from
-- 10:00 to 21:00 UTC, then the small compute ran out of CPU again and the app went down for hours.
-- Deal alerts were taking 10 s to 4 min a run and starting every 2 minutes.
--
--   deal alerts       every 2 min  -> every 5 min
--   shop price reader every 2 min  -> every 30 min (each tick still reads up to 3 due shops)
--   AI fault check    every 5 min  -> every 30 min
-- The ikman scan stays at app_settings.poll_interval_minutes = 15 (crawl-tick only checks each minute
-- whether a scan or an ad-page pass is due).

select cron.alter_job((select jobid from cron.job where jobname = 'notify-deals'), schedule := '1-59/5 * * * *');
select cron.alter_job((select jobid from cron.job where jobname = 'shop-prices'), schedule := '3-59/30 * * * *');
select cron.alter_job((select jobid from cron.job where jobname = 'llm-check'), schedule := '11-59/30 * * * *');
