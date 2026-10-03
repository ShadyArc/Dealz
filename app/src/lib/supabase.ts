import { createClient } from '@supabase/supabase-js';

// Publishable key: safe to ship in the app. Row level security limits it to reading the
// listing data and editing app_settings (see supabase/migrations). The service key never
// leaves the server.
const SUPABASE_URL = 'https://erhrfqcbgjjepxiuupdj.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_91cpT0hyje4rH5XryqZeQg_PmrFthKu';

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
