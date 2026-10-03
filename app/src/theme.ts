// Design tokens (approved previews, Oct 2026): dark ground, one orange accent taken from the
// app icon, green for the lower deal tiers, amber for suspicious, rose for damaged.

export const color = {
  bg: '#0B0D10',
  surface: '#14171C',
  surface2: '#1B1F26',
  photo: '#1E232B',
  line: '#22272F',
  lineStrong: '#2E343E',
  text: '#F2F4F7',
  textSoft: '#E4E7EC',
  textMuted: '#C7CDD6',
  textFaint: '#98A2B3',
  accent: '#F7861B', // icon orange: AAA, primary buttons, selection
  onAccent: '#1F0E02',
  accentSoft: '#3A2108',
  accentLine: '#5A3412',
  great: '#34D399',
  onGreat: '#052E1F',
  deal: '#6EE7B7',
  warn: '#FBBF24',
  warnBg: '#1F1A0E',
  warnLine: '#4A3A12',
  damaged: '#FDA4AF',
  onDamaged: '#4C0519',
  damagedSoft: '#3B1219',
  critical: '#7F1D1D',
  onCritical: '#FECACA',
} as const;

export const font = {
  regular: 'Manrope_400Regular',
  medium: 'Manrope_500Medium',
  semibold: 'Manrope_600SemiBold',
  bold: 'Manrope_700Bold',
  heavy: 'Manrope_800ExtraBold',
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 } as const;
export const radius = { sm: 7, md: 12, lg: 16, xl: 18, pill: 999 } as const;

/** Minimum touch target (Android guideline 48dp; 44 is the floor used in the designs). */
export const touch = 44;
