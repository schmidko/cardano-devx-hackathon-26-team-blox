import { theme as antdTheme, type ThemeConfig } from 'antd';

/**
 * One design-token source for both themes.
 *
 * The palette is deliberately two-toned: a calm Cardano blue carries every
 * primary action, a teal green marks creation (and the logo gradient), so the
 * UI has depth without shouting. Status colours stay reserved for meaning —
 * teal sits one step bluer than the success emerald, so "create" and "active"
 * never read as the same state.
 */

export type ThemeMode = 'light' | 'dark';

export interface Palette {
  primary: string;
  primaryHover: string;
  /** Create accent — green family, one step bluer than success so the two never read alike. */
  secondary: string;
  /** Hover/active shade for the create accent. */
  secondaryHover: string;
  page: string;
  surface: string;
  surfaceMuted: string;
  border: string;
  text: string;
  textMuted: string;
  header: string;
  glow: string;
  success: string;
  warning: string;
  danger: string;
}

export const palettes: Record<ThemeMode, Palette> = {
  /** "Midnight" — navy surfaces, Cardano blue actions, teal create accent. */
  dark: {
    primary: '#3b82f6',
    primaryHover: '#60a5fa',
    secondary: '#14b8a6',
    secondaryHover: '#2dd4bf',
    page: '#0a0f1c',
    surface: '#111827',
    surfaceMuted: '#161f31',
    border: '#243047',
    text: '#e8edf7',
    textMuted: '#93a4bf',
    header: 'rgba(10, 15, 28, 0.82)',
    glow: 'rgba(59, 130, 246, 0.16)',
    success: '#34d399',
    warning: '#fbbf24',
    danger: '#f87171',
  },
  /** "Porcelain" — paper-white surfaces, deep blue actions, teal create accent. */
  light: {
    primary: '#1d4ed8',
    primaryHover: '#1e40af',
    secondary: '#0f766e',
    secondaryHover: '#0d9488',
    page: '#f6f8fc',
    surface: '#ffffff',
    surfaceMuted: '#eef2f9',
    border: '#dce3ee',
    text: '#0f172a',
    textMuted: '#54637a',
    header: 'rgba(255, 255, 255, 0.86)',
    glow: 'rgba(29, 78, 216, 0.12)',
    success: '#0e9f6e',
    warning: '#b45309',
    danger: '#dc2626',
  },
};

/** Ant Design theme derived from the palette — the only place components are styled. */
export function antdThemeFor(mode: ThemeMode): ThemeConfig {
  const palette = palettes[mode];

  return {
    algorithm: mode === 'dark' ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: {
      colorPrimary: palette.primary,
      colorPrimaryHover: palette.primaryHover,
      colorInfo: palette.primary,
      colorSuccess: palette.success,
      colorWarning: palette.warning,
      colorError: palette.danger,
      colorBgBase: palette.page,
      colorBgContainer: palette.surface,
      colorBgElevated: palette.surface,
      colorBorder: palette.border,
      colorBorderSecondary: palette.border,
      colorText: palette.text,
      colorTextSecondary: palette.textMuted,
      colorLink: palette.primary,
      colorLinkHover: palette.primaryHover,
      borderRadius: 10,
      borderRadiusLG: 14,
      controlHeight: 38,
      fontSize: 15,
      fontFamily:
        "-apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, ui-sans-serif, system-ui, sans-serif",
      wireframe: false,
    },
    components: {
      Layout: {
        headerBg: 'transparent',
        bodyBg: 'transparent',
        headerPadding: '0 24px',
      },
      Card: {
        borderRadiusLG: 14,
        paddingLG: 20,
        headerFontSize: 15,
      },
      Button: {
        primaryShadow: 'none',
        defaultShadow: 'none',
        fontWeight: 500,
      },
      Table: {
        headerBg: palette.surfaceMuted,
        headerColor: palette.textMuted,
        rowHoverBg: palette.surfaceMuted,
        borderColor: palette.border,
        cellPaddingBlock: 12,
      },
      Input: { paddingBlock: 7 },
      Select: { optionSelectedBg: palette.surfaceMuted },
      Segmented: { itemSelectedBg: palette.surface },
      Alert: { borderRadiusLG: 12 },
      Tag: { borderRadiusSM: 999 },
    },
  };
}

/** Brand gradient for the logo mark — the one place the two accents meet. */
export function brandGradient(mode: ThemeMode): string {
  const palette = palettes[mode];
  return `linear-gradient(135deg, ${palette.primary} 0%, ${palette.secondary} 100%)`;
}
