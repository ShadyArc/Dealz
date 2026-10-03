-- Owner preference: feeds open newest first (was best deal first).
alter table public.app_settings alter column feed_defaults set default
  '{"sort": "newest", "towns": [], "category": "mobile-phones", "districts": [], "showMembers": true, "hideOlderThanDays": null}';
update public.app_settings set feed_defaults = feed_defaults || '{"sort": "newest"}' where id = 1;
