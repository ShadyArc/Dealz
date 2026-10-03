// Push alerts (M5). The server (notify_deals, every 2 min) sends through Expo's push service to
// the tokens registered here; preferences live in app_settings.notification_prefs.
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { supabase } from './supabase';

/** Must match channelId in the server's messages. */
const CHANNEL = 'deals';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldPlaySound: true, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }),
});

export type PushState =
  | { kind: 'checking' }
  | { kind: 'unsupported' }                      // emulator without Play services, web
  | { kind: 'denied'; canAsk: boolean }          // canAsk false: only system settings can turn it on
  | { kind: 'ready'; token: string }
  | { kind: 'error'; message: string };

let state: PushState = { kind: 'checking' };
const listeners = new Set<() => void>();
function set(s: PushState) {
  state = s;
  listeners.forEach(l => l());
}

export function usePushState() {
  return useSyncExternalStore(l => (listeners.add(l), () => listeners.delete(l)), () => state);
}

/** Gets this phone's push token and registers it. ask: show the permission prompt if allowed. */
export async function registerPush(ask: boolean): Promise<PushState> {
  if (!Device.isDevice || Platform.OS === 'web') {
    set({ kind: 'unsupported' });
    return state;
  }
  try {
    // Android 13+ only shows the permission prompt once a channel exists.
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL, {
        name: 'New deals',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 200, 120, 200],
        lightColor: '#F7861B',
      });
    }
    let perm = await Notifications.getPermissionsAsync();
    if (perm.status !== 'granted' && ask && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
    if (perm.status !== 'granted') {
      set({ kind: 'denied', canAsk: perm.canAskAgain });
      return state;
    }
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    const { error } = await supabase.rpc('register_device', { p_token: token });
    if (error) throw new Error(error.message);
    set({ kind: 'ready', token });
  } catch (e) {
    set({ kind: 'error', message: (e as Error).message });
  }
  return state;
}

export async function sendTestPush(token: string) {
  const { data, error } = await supabase.rpc('send_test_push', { p_token: token });
  if (error) throw new Error(error.message);
  return data as 'sent' | 'wait a minute' | 'not registered';
}

export interface DeviceStatus { registered: boolean; disabled: boolean; last_error: string | null; alerts_24h: number }
export async function fetchDeviceStatus(token: string) {
  const { data, error } = await supabase.rpc('device_status', { p_token: token });
  if (error) throw new Error(error.message);
  return data as DeviceStatus | null;
}

/** Tapping an alert opens the ad (or the Deals tab for a summary alert). Mount inside the navigator. */
export function useAlertTaps() {
  useEffect(() => {
    if (Platform.OS === 'web') return; // browser previews have no notifications
    const open = (r: Notifications.NotificationResponse | null) => {
      if (!r) return;
      const data = r.notification.request.content.data as { id?: string; shopKey?: string } | undefined;
      Notifications.clearLastNotificationResponse();
      if (data?.id) router.push(`/ad/${data.id}`);
      else if (data?.shopKey) router.push({ pathname: '/shop/[key]', params: { key: data.shopKey } });
      else router.navigate('/');
    };
    open(Notifications.getLastNotificationResponse());
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, []);
}
