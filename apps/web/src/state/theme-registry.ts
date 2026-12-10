import type { AppTheme } from '../types';

export type ThemeTone = 'light' | 'dark';

export type ThemeLabelKey =
  | 'settings.themeLight'
  | 'settings.themeDark'
  | 'settings.themeMidnight'
  | 'settings.themeNord'
  | 'settings.themeSepia'
  | 'settings.themeContrast';

export interface AppThemePreview {
  bg: string;
  panel: string;
  ink: string;
  border: string;
}

export interface AppThemeDef {
  id: AppTheme;
  tone: ThemeTone;
  labelKey: ThemeLabelKey;
  accent: string;
  preview: AppThemePreview;
}

export const DEFAULT_APP_THEME: AppTheme = 'light';

export const APP_THEMES: readonly AppThemeDef[] = [
  {
    id: 'light',
    tone: 'light',
    labelKey: 'settings.themeLight',
    accent: '#353535',
    preview: {
      bg: '#ffffff',
      panel: '#fafafa',
      ink: '#202020',
      border: '#dbdbdb',
    },
  },
  {
    id: 'dark',
    tone: 'dark',
    labelKey: 'settings.themeDark',
    accent: '#ededed',
    preview: {
      bg: '#202020',
      panel: '#353535',
      ink: '#fafafa',
      border: '#5c5c5c',
    },
  },
  {
    id: 'midnight',
    tone: 'dark',
    labelKey: 'settings.themeMidnight',
    accent: '#1a74ff',
    preview: {
      bg: '#000000',
      panel: '#0a0a0c',
      ink: '#ffffff',
      border: '#26262c',
    },
  },
  {
    id: 'nord',
    tone: 'dark',
    labelKey: 'settings.themeNord',
    accent: '#88c0d0',
    preview: {
      bg: '#2e3440',
      panel: '#3b4252',
      ink: '#eceff4',
      border: '#4c566a',
    },
  },
  {
    id: 'sepia',
    tone: 'light',
    labelKey: 'settings.themeSepia',
    accent: '#8a5a2b',
    preview: {
      bg: '#f6eedc',
      panel: '#efe4cc',
      ink: '#2b2318',
      border: '#d8c8a8',
    },
  },
  {
    id: 'contrast',
    tone: 'dark',
    labelKey: 'settings.themeContrast',
    accent: '#ffff00',
    preview: {
      bg: '#000000',
      panel: '#000000',
      ink: '#ffffff',
      border: '#ffffff',
    },
  },
];

const APP_THEME_BY_ID = new Map<string, AppThemeDef>(
  APP_THEMES.map((theme) => [theme.id, theme]),
);

export function isAppTheme(value: unknown): value is AppTheme {
  return typeof value === 'string' && APP_THEME_BY_ID.has(value);
}

export function getAppTheme(id: AppTheme): AppThemeDef {
  return APP_THEME_BY_ID.get(id) ?? APP_THEME_BY_ID.get(DEFAULT_APP_THEME)!;
}

export function themeTone(id: AppTheme): ThemeTone {
  return getAppTheme(id).tone;
}

export function resolveAppTheme(value: unknown): AppTheme {
  return isAppTheme(value) ? value : DEFAULT_APP_THEME;
}
