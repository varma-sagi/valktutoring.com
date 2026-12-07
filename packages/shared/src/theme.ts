/**
 * Shared Material Design 3 (Google-inspired) Design Tokens
 * Consumed by both Next.js Web (apps/web) and React Native Android/iOS (apps/mobile).
 *
 * Brand Accents:
 * - Primary Blue:   #4285F4 (accessible filled/text variant: #1A73E8 for WCAG AA >= 4.5:1 on white)
 * - Secondary Red:  #EA4335 (accessible filled/text variant: #D93025)
 * - Secondary Gold: #FBBC05 (accessible text variant: #8F4F00 / container #FEF7E0)
 * - Secondary Green:#34A853 (accessible filled/text variant: #1E8E3E / #137333)
 */

export const M3_COLORS = {
  // Brand seeds (single-color Academic Slate Blue system harmonized with VALK emblem)
  brandBlue: '#355478',
  brandRed: '#B33A3A',
  brandYellow: '#8F6524',
  brandGreen: '#2E6F5E',

  // Primary (Academic Slate Blue) — WCAG AA accessible tonal roles
  primary: '#355478',
  primaryHover: '#284260',
  onPrimary: '#FFFFFF',
  primaryContainer: '#D6E3F0',
  primaryContainerSoft: '#EEF3F8',
  onPrimaryContainer: '#162B42',

  // Secondary (Muted Sage Teal) — Semantic success & active states only
  secondary: '#2E6F5E',
  secondaryHover: '#235749',
  onSecondary: '#FFFFFF',
  secondaryContainer: '#CFE5DF',
  secondaryContainerSoft: '#EAF3F0',
  onSecondaryContainer: '#153E34',

  // Tertiary (Muted Warm Ochre) — Semantic warnings only
  tertiary: '#8F6524',
  onTertiary: '#FFFFFF',
  tertiaryContainer: '#F2E2BE',
  tertiaryContainerSoft: '#FBF5E8',
  onTertiaryContainer: '#543A0E',

  // Error / Alert (Muted Terracotta Red) — Destructive actions & errors only
  error: '#B33A3A',
  errorHover: '#8F2A2A',
  onError: '#FFFFFF',
  errorContainer: '#F4D0D0',
  errorContainerSoft: '#FBECEC',
  onErrorContainer: '#6E1B1B',

  // Material 3 Cool-Neutral Surface Hierarchy
  background: '#FFFFFF',
  surface: '#F7F9FB',
  surfaceContainerLowest: '#FFFFFF',
  surfaceContainerLow: '#F7F9FB',
  surfaceContainer: '#EFF3F7',
  surfaceContainerHigh: '#E5EBF1',
  surfaceContainerHighest: '#D8E0E8',

  // Typography & Outlines
  onSurface: '#1A232E',
  onSurfaceVariant: '#4C5968',
  outline: '#7A8796',
  outlineVariant: '#D9E1EA',
  inverseSurface: '#1E2936',
  inverseOnSurface: '#F7F9FB',
} as const;

export const M3_TYPOGRAPHY = {
  displayMedium: { fontSize: 36, lineHeight: 44, fontWeight: '700' as const, letterSpacing: -0.5 },
  headlineMedium: { fontSize: 28, lineHeight: 36, fontWeight: '700' as const, letterSpacing: -0.25 },
  headlineSmall: { fontSize: 22, lineHeight: 28, fontWeight: '700' as const, letterSpacing: 0 },
  titleLarge: { fontSize: 20, lineHeight: 26, fontWeight: '600' as const, letterSpacing: 0 },
  titleMedium: { fontSize: 16, lineHeight: 24, fontWeight: '600' as const, letterSpacing: 0.1 },
  titleSmall: { fontSize: 14, lineHeight: 20, fontWeight: '600' as const, letterSpacing: 0.1 },
  bodyLarge: { fontSize: 16, lineHeight: 24, fontWeight: '400' as const, letterSpacing: 0.15 },
  bodyMedium: { fontSize: 14, lineHeight: 20, fontWeight: '400' as const, letterSpacing: 0.2 },
  bodySmall: { fontSize: 12, lineHeight: 16, fontWeight: '400' as const, letterSpacing: 0.3 },
  labelLarge: { fontSize: 14, lineHeight: 20, fontWeight: '600' as const, letterSpacing: 0.1 },
  labelMedium: { fontSize: 12, lineHeight: 16, fontWeight: '600' as const, letterSpacing: 0.4 },
  labelSmall: { fontSize: 11, lineHeight: 14, fontWeight: '600' as const, letterSpacing: 0.5 },
} as const;

export const M3_SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

export const M3_RADIUS = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 28,
  full: 9999,
} as const;

export const M3_ELEVATION = {
  level0: {
    css: 'none',
    native: { shadowColor: '#000', shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0, shadowRadius: 0, elevation: 0 },
  },
  level1: {
    css: '0 1px 2px rgba(60,64,67,0.12), 0 1px 3px 1px rgba(60,64,67,0.08)',
    native: { shadowColor: '#202124', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.08, shadowRadius: 3, elevation: 2 },
  },
  level2: {
    css: '0 2px 6px 2px rgba(60,64,67,0.10), 0 1px 2px rgba(60,64,67,0.14)',
    native: { shadowColor: '#202124', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 4 },
  },
  level3: {
    css: '0 4px 12px 3px rgba(60,64,67,0.12), 0 1px 3px rgba(60,64,67,0.15)',
    native: { shadowColor: '#202124', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.15, shadowRadius: 10, elevation: 6 },
  },
} as const;

export const M3_MOTION = {
  durationShortMs: 150,
  durationMediumMs: 250,
  durationLongMs: 350,
  easingStandard: 'cubic-bezier(0.2, 0, 0, 1)',
  easingEmphasized: 'cubic-bezier(0.05, 0.7, 0.1, 1)',
} as const;

export const M3_BREAKPOINTS = {
  compactMax: 600,
  mediumMax: 1024,
  expandedMin: 1024,
} as const;

export const M3_THEME = {
  colors: M3_COLORS,
  typography: M3_TYPOGRAPHY,
  spacing: M3_SPACING,
  radius: M3_RADIUS,
  elevation: M3_ELEVATION,
  motion: M3_MOTION,
  breakpoints: M3_BREAKPOINTS,
} as const;

export type M3Theme = typeof M3_THEME;
