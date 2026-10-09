import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';

// Publishable key: safe to ship in the app. Row level security limits it to reading the
// listing data and the signed-in account's own prefs; app-wide settings are admin-only
// (see supabase/migrations). The service key never leaves the server.
const SUPABASE_URL = 'https://erhrfqcbgjjepxiuupdj.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_91cpT0hyje4rH5XryqZeQg_PmrFthKu';

/** Where supabase-js keeps the signed-in session on the phone (its default key for this project). */
export const SESSION_STORAGE_KEY = `sb-${SUPABASE_URL.replace('https://', '').split('.')[0]}-auth-token`;

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    storage: AsyncStorage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    flowType: 'pkce', // Google sign-in returns a code to dealz://auth-callback
  },
});

// Refresh the session only while the app is in the foreground.
AppState.addEventListener('change', state => {
  if (state === 'active') supabase.auth.startAutoRefresh();
  else supabase.auth.stopAutoRefresh();
});
