import { THEME_IDS, type ThemeDefinition, type ThemeId } from './contract.ts'

export const THEMES = [
  { id: 'classic', name: '经典外观', description: '暖白与墨青，配以杏金色细节', material: 'classic' },
  { id: 'pearl-lilac', name: '珍珠灰紫', description: '柔和灰紫与克制的珍珠高光', material: 'pearl' },
  { id: 'mist-blue', name: '雾银蓝', description: '清晰的蓝灰层次与轻雾表面', material: 'frosted' },
  { id: 'smoky-rose', name: '暖银烟玫瑰', description: '温暖银灰与低饱和玫瑰色', material: 'satin' },
] as const satisfies readonly ThemeDefinition[]

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && THEME_IDS.some(themeId => themeId === value)
}

export function getTheme(value: string): ThemeDefinition | undefined {
  return THEMES.find(theme => theme.id === value)
}
