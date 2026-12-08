-- Market-price recompute: only from the half-hourly cron run (8 Dec).
--
-- refresh_pricing recomputes market prices when the last recompute is over 30 minutes old, else it
-- only scores. Two problems, both in the run logs:
--
--   1. The cron run at :00 / :30 often skipped: the previous recompute's finish time is the start of
--      its transaction (now()), and the next run starts a few hundredths of a second earlier past the
--      half hour, so "over 30 minutes ago" was false. Recomputes happened every 30 or 60 minutes.
--      The window is now 28 minutes.
--   2. Then the crawler's call after the next ikman scan tried the recompute. Through the API it has
--      8 seconds (authenticator's statement_timeout); a recompute and the rescoring after it take
--      longer, so it was cancelled (refresh_pricing timed out on 45 scans in the last 30 hours, the
--      rest of them because scoring itself was slow before 20261208030000_scoring_queue). A
--      cancelled call also undoes the scoring of the ads that scan just found, so new deals waited
--      for the next 10-minute scoring run. A caller with a time limit under a minute now only scores
--      (the cron runs have the server's 2 minutes).
--
-- Patched in place from the live definition; the migration stops if the text isn't found exactly once.

set lock_timeout = '5s';

create function pg_temp.replace_once(p_src text, p_old text, p_new text, p_what text) returns text
language plpgsql as $$
begin
  if p_old = '' or (length(p_src) - length(replace(p_src, p_old, ''))) / length(p_old) <> 1 then
    raise exception '%: live definition differs from what this migration expects (%)', p_what, left(p_old, 60);
  end if;
  return replace(p_src, p_old, p_new);
end $$;

do $do$
declare d text;
begin
  d := pg_get_functiondef('public.refresh_pricing()'::regprocedure);
  d := pg_temp.replace_once(d,
    $o$and finished_at > now() - interval '30 minutes')$o$,
$r$and finished_at > now() - interval '28 minutes')
     -- a caller with a short time limit (the crawler through the API: 8 s) can't finish a recompute,
     -- and its cancelled call would also undo the scoring of the ads it just found
     or current_setting('statement_timeout')::interval between interval '1 millisecond' and interval '1 minute'$r$,
    'refresh_pricing');
  execute d;
end $do$;
