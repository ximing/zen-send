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
    bgPrimary: '#191A19',
    bgSurface: '#242523',
    bgElevated: '#2E2F2C',
    bgSidebar: '#1F201F',
    bgHeader: '#242523',
    bgOverlay: 'rgba(0, 0, 0, 0.7)',
    primary: '#A6B798',
    primaryHover: '#B8C7AB',
    primaryPressed: '#91A482',
    onPrimary: '#20231E',
    secondary: '#A3A39C',
    secondaryHover: '#BAB9B2',
    accent: '#A6B798',
    accentSoft: 'rgba(166, 183, 152, 0.14)',
    textPrimary: '#E8E7E2',
    textSecondary: '#A3A39C',
    textMuted: '#7F807A',
    textFaint: '#555650',
    textDisabled: '#50514D',
    onSurface: '#E8E7E2',
    borderSubtle: '#363733',
    borderFocus: '#A6B798',
    scrollbarThumb: '#5D5F58',
    scrollbarThumbHover: '#7B7E74',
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
