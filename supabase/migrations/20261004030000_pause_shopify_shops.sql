-- Francium, SimplyTek and TechSparrow sit behind Cloudflare, which answers every request from the
-- reader's servers with 429 "retry after 60 s", even the first one of the day: a block on the
-- server IP range, not on how fast we read. We don't work around bot protection, so these shops
-- are paused (their offers drop out of the Shops tab) until they can be read some other allowed way.
update public.shops
set enabled = false, busy_until = null,
    last_error = 'Paused: Cloudflare answers 429 to every request from Supabase servers (IP-range block)'
where id in ('francium', 'simplytek', 'techsparrow');
