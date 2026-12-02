export const theme = {
  light: {
    bgPrimary: '#F5F6F2',
    bgSurface: '#FFFFFF',
    bgElevated: '#E7EAE2',
    bgSidebar: '#EDF0E9',
    bgOverlay: 'rgba(0, 0, 0, 0.5)',
    primary: '#2B3227',
    primaryHover: '#3B4435',
    primaryPressed: '#1D231B',
    onPrimary: '#F7F9F4',
    secondary: '#646E5D',
    secondaryHover: '#525C4B',
    accent: '#6D7F5D',
    accentSoft: 'rgba(109, 127, 93, 0.13)',
    textPrimary: '#292E26',
    textSecondary: '#646E5D',
    textMuted: '#7B8473',
    textDisabled: '#C3CABD',
    onSurface: '#292E26',
    borderSubtle: '#DDE2D7',
    borderFocus: '#6D7F5D',
    scrollbarThumb: '#7F8E72',
    scrollbarThumbHover: '#637355',
    success: '#6D7F5D',
    warning: '#ca8a04',
    error: '#dc2626',
    info: '#2563eb',
  },
  dark: {
    bgPrimary: '#181A17',
    bgSurface: '#242721',
    bgElevated: '#30352C',
    bgSidebar: '#1F221D',
    bgHeader: '#242721',
    bgOverlay: 'rgba(0, 0, 0, 0.7)',
    primary: '#A6B798',
    primaryHover: '#B8C7AB',
    primaryPressed: '#91A482',
    onPrimary: '#1B2118',
    secondary: '#A4AC9D',
    secondaryHover: '#BAC2B3',
    accent: '#A6B798',
    accentSoft: 'rgba(166, 183, 152, 0.14)',
    textPrimary: '#E9ECE4',
    textSecondary: '#A4AC9D',
    textMuted: '#808A78',
    textFaint: '#596250',
    textDisabled: '#545D4D',
    onSurface: '#E9ECE4',
    borderSubtle: '#363C31',
    borderFocus: '#A6B798',
    scrollbarThumb: '#606C57',
    scrollbarThumbHover: '#849475',
    success: '#A6B798',
    warning: '#fbbf24',
    error: '#f87171',
    info: '#60a5fa',
  },
} as const satisfies Record<'light' | 'dark', Theme>;

export type Theme = {
  bgPrimary: string;
  bgSurface: string;
  bgElevated: string;
  bgSidebar: string;
  bgHeader?: string;
  bgOverlay: string;
  primary: string;
  primaryHover: string;
  primaryPressed: string;
  onPrimary: string;
  secondary: string;
  secondaryHover: string;
  accent: string;
  accentSoft: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textFaint?: string;
  textDisabled: string;
  onSurface: string;
  borderSubtle: string;
  borderFocus: string;
  scrollbarThumb: string;
  scrollbarThumbHover: string;
  success: string;
  warning: string;
  error: string;
  info: string;
};

export type ThemeMode = 'light' | 'dark' | 'system';
export const storageKey = 'zen-send-theme';

export function getSystemTheme(): 'light' | 'dark' {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function getResolvedTheme(mode: ThemeMode): 'light' | 'dark' {
  return mode === 'system' ? getSystemTheme() : mode;
}
