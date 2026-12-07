import type { AppearancePreference, ResolvedAppearance } from './contract.ts'
import { isThemeId } from './registry.ts'

export function resolveAppearance(preference: AppearancePreference, systemDark: boolean): ResolvedAppearance {
  const scheme = preference.mode === 'system' ? (systemDark ? 'dark' : 'light') : preference.mode
  if (isThemeId(preference.themeId)) return { themeId: preference.themeId, scheme, issue: null }
  return { themeId: 'classic', scheme, issue: 'unknown-theme' }
}
