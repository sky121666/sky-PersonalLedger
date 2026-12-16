export const colorRoles = ['primary', 'card', 'income', 'expense'] as const
export type ColorRole = (typeof colorRoles)[number]
export type CustomPalette = Record<ColorRole, string> & { version: 1; enabled: boolean }

export const THEME_IDS = ['classic', 'pearl-lilac', 'mist-blue', 'smoky-rose'] as const

export type ThemeId = (typeof THEME_IDS)[number]
export type ThemeMode = 'light' | 'dark' | 'system'
export type ResolvedScheme = 'light' | 'dark'
export type AppearancePreference = { themeId: string; mode: ThemeMode; custom?: CustomPalette }
export type ResolvedAppearance = {
  themeId: ThemeId
  scheme: ResolvedScheme
  issue: 'unknown-theme' | null
}

export type ThemeMaterial = 'classic' | 'pearl' | 'frosted' | 'satin'
export type ThemeDefinition = {
  readonly id: ThemeId
  readonly name: string
  readonly description: string
  readonly material: ThemeMaterial
}

export const REQUIRED_THEME_TOKENS = [
  '--ledger-canvas',
  '--ledger-surface',
  '--ledger-surface-subtle',
  '--ledger-surface-raised',
  '--ledger-surface-overlay',
  '--ledger-text',
  '--ledger-text-secondary',
  '--ledger-text-placeholder',
  '--ledger-text-disabled',
  '--ledger-text-on-action',
  '--ledger-line',
  '--ledger-line-subtle',
  '--ledger-control-line',
  '--ledger-focus-ring',
  '--ledger-divider',
  '--ledger-action',
  '--ledger-action-hover',
  '--ledger-action-pressed',
  '--ledger-action-subtle',
  '--ledger-action-disabled',
  '--ledger-selection',
  '--ledger-selection-text',
  '--ledger-selected-control',
  '--ledger-success-text',
  '--ledger-success-surface',
  '--ledger-success-line',
  '--ledger-warning-text',
  '--ledger-warning-surface',
  '--ledger-warning-line',
  '--ledger-error-text',
  '--ledger-error-surface',
  '--ledger-error-line',
  '--ledger-info-text',
  '--ledger-info-surface',
  '--ledger-info-line',
  '--ledger-flow-start',
  '--ledger-flow-end',
  '--ledger-flow-highlight',
  '--ledger-flow-income',
  '--ledger-flow-expense',
  '--ledger-income',
  '--ledger-expense',
  '--ledger-transfer',
  '--ledger-neutral',
  '--ledger-unknown',
  '--ledger-series-income',
  '--ledger-series-expense',
  '--ledger-series-1',
  '--ledger-series-2',
  '--ledger-series-3',
  '--ledger-series-4',
  '--ledger-series-5',
  '--ledger-series-6',
  '--ledger-chart-grid',
  '--ledger-chart-axis',
  '--ledger-chart-tooltip',
  '--ledger-chart-tooltip-text',
  '--ledger-chart-empty',
  '--ledger-surface-opacity',
  '--ledger-highlight',
  '--ledger-shadow-card',
  '--ledger-shadow-overlay',
  '--ledger-backdrop',
  '--ledger-surface-glass',
  '--ledger-surface-panel',
  '--ledger-card-radius',
  '--ledger-control-radius',
  '--ledger-dialog-radius',
  '--ledger-control-height',
  '--ledger-content-width',
  '--ledger-wide-width',
  '--ledger-motion-press',
  '--ledger-motion-hover',
  '--ledger-motion-selection',
  '--ledger-motion-overlay-enter',
  '--ledger-motion-overlay-exit',
  '--ledger-motion-theme-switch',
  '--ledger-motion-layout',
  '--ledger-ease-standard',
  '--ledger-ease-emphasized',
  '--ledger-finance-canvas',
  '--ledger-surface-field',
  '--ledger-link',
  '--ledger-scroll-thumb',
  '--ledger-text-utility',
  '--ledger-material',
] as const
