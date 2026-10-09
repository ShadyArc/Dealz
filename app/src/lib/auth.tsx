// Google sign-in through Supabase Auth: the Google page opens in the browser and comes back to
// dealz://auth-callback with a code that becomes the session (stored on the phone).
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { SESSION_STORAGE_KEY, supabase } from './supabase';

WebBrowser.maybeCompleteAuthSession();

interface Auth {
  session: Session | null;
  /** false until the stored session has been read */
  ready: boolean;
  isAdmin: boolean;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let settled = false;
    supabase.auth.getSession().then(({ data }) => { settled = true; setSession(data.session); setReady(true); });
    // getSession refreshes an expired session over the network first; when the server is slow that
    // can take minutes and the splash screen would stay up. Open the app after a few seconds with
    // the session saved on the phone; the real one replaces it as soon as the refresh finishes.
    const t = setTimeout(async () => {
      if (settled) return;
      try {
        const saved = await AsyncStorage.getItem(SESSION_STORAGE_KEY);
        if (!settled && saved) setSession(JSON.parse(saved) as Session);
      } catch { /* nothing saved: the sign-in screen shows */ }
      setReady(true);
    }, 4000);
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => { clearTimeout(t); data.subscription.unsubscribe(); };
  }, []);

  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) { setIsAdmin(false); return; }
    supabase.rpc('is_admin').then(({ data }) => setIsAdmin(data === true));
  }, [userId]);

  const value = useMemo<Auth>(() => ({
    session, ready, isAdmin,
    async signInWithGoogle() {
      const redirectTo = Linking.createURL('auth-callback');
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } },
      });
      if (error || !data.url) throw new Error(error?.message ?? 'Could not start Google sign-in');
      const res = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
      if (res.type !== 'success') return; // closed by the user
      const url = new URL(res.url);
      const code = url.searchParams.get('code');
      if (!code) throw new Error(url.searchParams.get('error_description') ?? 'Google sign-in was cancelled');
      const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
      if (exchangeError) throw new Error(exchangeError.message);
    },
    async signOut() {
      await supabase.auth.signOut();
    },
  }), [session, ready, isAdmin]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): Auth {
  const a = useContext(Ctx);
  if (!a) throw new Error('useAuth outside AuthProvider');
  return a;
}
