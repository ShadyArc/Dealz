import { Feather } from '@expo/vector-icons';
import { Tabs } from 'expo-router/js-tabs';
import { useEffect } from 'react';
import { View } from 'react-native';
import type { IconName } from '../../components/ui';
import { registerPush, useAlertTaps } from '../../lib/push';
import { color, font } from '../../theme';

function TabIcon({ name, focused, tint }: { name: IconName; focused: boolean; tint: string }) {
  return (
    <View style={{ width: 56, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: focused ? tint : 'transparent' }}>
      <Feather name={name} size={20} color={focused ? (tint === color.damagedSoft ? color.damaged : color.accent) : color.textFaint} />
    </View>
  );
}

export default function TabsLayout() {
  useAlertTaps();
  // Registers this phone for alerts (asks for permission the first time).
  useEffect(() => { registerPush(true); }, []);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: { backgroundColor: color.bg, borderTopColor: '#1E232B', height: 76, paddingTop: 8, paddingBottom: 14 },
        tabBarActiveTintColor: color.text,
        tabBarInactiveTintColor: color.textFaint,
        tabBarLabelStyle: { fontFamily: font.bold, fontSize: 11 },
      }}>
      <Tabs.Screen name="index" options={{ title: 'Deals', tabBarIcon: ({ focused }) => <TabIcon name="tag" focused={focused} tint={color.accentSoft} /> }} />
      <Tabs.Screen name="damaged" options={{ title: 'Damaged', tabBarIcon: ({ focused }) => <TabIcon name="tool" focused={focused} tint={color.damagedSoft} /> }} />
      <Tabs.Screen name="alerts" options={{ title: 'Alerts', tabBarIcon: ({ focused }) => <TabIcon name="bell" focused={focused} tint={color.accentSoft} /> }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings', tabBarIcon: ({ focused }) => <TabIcon name="sliders" focused={focused} tint={color.accentSoft} /> }} />
    </Tabs>
  );
}
