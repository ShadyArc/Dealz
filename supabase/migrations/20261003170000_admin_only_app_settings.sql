-- App-wide settings (scanning, AI check, market, defaults for new accounts) can only be changed by
-- admins now; everyone keeps their own levels and alerts in user_prefs.
alter policy "update settings" on public.app_settings to authenticated
  using (public.is_admin()) with check (public.is_admin());
