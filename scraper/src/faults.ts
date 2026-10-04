// One fixed list of phone faults and locks, shared by the keyword rules (defects.ts) and the AI
// check (llm.ts). Each has a buyer-facing label and a severity that is decided here, not guessed
// per ad, so the same problem always reads and ranks the same way. "Won't turn on" is only for a
// phone that is itself dead: a part that doesn't work is named as that part.

import type { Severity } from './defects.ts';

export const FAULTS = {
  wont_power_on: { label: "Won't turn on", severity: 'critical' },
  board_fault: { label: 'Board fault', severity: 'critical' },
  boot_loop: { label: 'Stuck on logo / restarting', severity: 'critical' },
  for_parts: { label: 'Sold for parts', severity: 'critical' },
  water_damage: { label: 'Water damaged', severity: 'major' },
  screen_cracked: { label: 'Screen cracked', severity: 'major' },
  display_fault: { label: 'Display fault (lines / spots)', severity: 'major' },
  touch_fault: { label: 'Touch fault', severity: 'major' },
  back_glass_cracked: { label: 'Back glass cracked', severity: 'major' },
  body_damage: { label: 'Body dents / damage', severity: 'minor' },
  face_id: { label: 'Face ID not working', severity: 'major' },
  touch_id: { label: 'Touch ID / fingerprint not working', severity: 'major' },
  rear_camera: { label: 'Back camera fault', severity: 'major' },
  front_camera: { label: 'Front camera fault', severity: 'major' },
  speaker_mic: { label: 'Speaker / mic fault', severity: 'major' },
  sim_network: { label: 'SIM / network not working', severity: 'major' },
  wifi_bluetooth: { label: 'WiFi / Bluetooth fault', severity: 'major' },
  charging: { label: 'Charging fault', severity: 'major' },
  battery_weak: { label: 'Weak battery', severity: 'minor' },
  buttons: { label: 'Button fault', severity: 'minor' },
  other: { label: 'Other fault', severity: 'major' },
} as const satisfies Record<string, { label: string; severity: Severity }>;

export type FaultCode = keyof typeof FAULTS;
export const FAULT_CODES = Object.keys(FAULTS) as FaultCode[];

export const LOCKS = {
  icloud_locked: { label: 'iCloud locked', severity: 'critical' },
  bypassed: { label: 'iCloud bypassed (WiFi only)', severity: 'critical' },
  mdm: { label: 'MDM locked', severity: 'critical' },
  google_frp: { label: 'Google / FRP locked', severity: 'critical' },
  carrier_locked: { label: 'Carrier locked', severity: 'major' },
  blacklisted: { label: 'Blacklisted IMEI', severity: 'critical' },
} as const satisfies Record<string, { label: string; severity: Severity }>;

export type LockCode = keyof typeof LOCKS;
export const LOCK_CODES = Object.keys(LOCKS) as LockCode[];

// Graphics cards: their own faults (the phone list doesn't fit: no screen, Face ID or SIM).
export const GPU_FAULTS = {
  no_output: { label: 'Dead / no display output', severity: 'critical' },
  for_parts: { label: 'Sold for parts', severity: 'critical' },
  artifacts: { label: 'Artifacts on screen', severity: 'major' },
  crashes: { label: 'Crashes / driver errors', severity: 'major' },
  overheating: { label: 'Overheating', severity: 'major' },
  power_issue: { label: 'Power issue', severity: 'major' },
  vram_fault: { label: 'VRAM / memory fault', severity: 'major' },
  physical_damage: { label: 'Physical damage (board / connector)', severity: 'major' },
  fan_fault: { label: 'Fan fault', severity: 'minor' },
  other: { label: 'Other fault', severity: 'major' },
} as const satisfies Record<string, { label: string; severity: Severity }>;

export type GpuFaultCode = keyof typeof GPU_FAULTS;
export const GPU_FAULT_CODES = Object.keys(GPU_FAULTS) as GpuFaultCode[];
