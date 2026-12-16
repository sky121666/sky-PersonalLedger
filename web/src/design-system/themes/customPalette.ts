import { colorRoles, type CustomPalette, type ResolvedScheme } from './contract.ts'
export { colorRoles, type ColorRole, type CustomPalette } from './contract.ts'

export const defaultPalette: Readonly<CustomPalette> = {
  version: 1, enabled: false, primary: '#395b93', card: '#23385c', income: '#16745b', expense: '#ae493d',
}

export function isCustomPalette(value: unknown): value is CustomPalette {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const data = value as Record<string, unknown>
  return Object.keys(data).length === 6 && data.version === 1 && typeof data.enabled === 'boolean' &&
    colorRoles.every(key => typeof data[key] === 'string' && /^#[0-9a-f]{6}$/i.test(data[key]))
}

export function samePalette(a: CustomPalette = defaultPalette, b: CustomPalette = defaultPalette): boolean {
  return a.enabled === b.enabled && colorRoles.every(key => a[key].toLowerCase() === b[key].toLowerCase())
}

type RGB = [number, number, number]
const white: RGB = [255, 255, 255]
const black: RGB = [0, 0, 0]
function rgb(value: string): RGB {
  return [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16)) as RGB
}
function hex(color: RGB) {
  return '#' + color.map(v => v.toString(16).padStart(2, '0')).join('')
}
function mix(a: RGB, b: RGB, percent: number): RGB {
  return a.map((v, i) => Math.round((v * (100 - percent) + b[i]! * percent) / 100)) as RGB
}
function luminance(color: RGB) {
  const channel = (v: number) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4
  return .2126 * channel(color[0] / 255) + .7152 * channel(color[1] / 255) + .0722 * channel(color[2] / 255)
}

// 和 Flutter custom_palette.dart 使用相同的 8 位 sRGB 取整和亮度边界。
// 四套基底里最暗的浅色表面和最亮的深色浮层都要能读清小字号金额。
function adjust(color: RGB, lighten: boolean, target: number): RGB {
  const readable = (c: RGB) => lighten ? luminance(c) >= target : luminance(c) <= target
  if (readable(color)) return color
  const end = lighten ? white : black
  let low = 1, high = 100
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (readable(mix(color, end, mid))) high = mid
    else low = mid + 1
  }
  return mix(color, end, low)
}

export function customProperties(palette: CustomPalette | undefined, scheme: ResolvedScheme): Record<string, string> {
  if (!palette?.enabled || !isCustomPalette(palette)) return {}
  const dark = scheme === 'dark'
  const amount = (color: string) => adjust(rgb(color), dark, dark ? .42 : .137)
  const primary = amount(palette.primary)
  const onPrimary = dark ? rgb('#101820') : white
  const end = dark ? white : black
  const card = adjust(rgb(palette.card), false, .068)
  const income = hex(amount(palette.income)), expense = hex(amount(palette.expense))
  return {
    '--ledger-action': hex(primary),
    '--ledger-text-on-action': hex(onPrimary),
    '--ledger-action-hover': hex(mix(primary, end, 10)),
    '--ledger-action-pressed': hex(mix(primary, end, 20)),
    '--ledger-action-subtle': hex(mix(primary, onPrimary, dark ? 89 : 94)),
    '--ledger-focus-ring': hex(primary),
    '--ledger-selected-control': hex(primary),
    '--ledger-link': hex(primary),
    '--ledger-selection': hex(mix(primary, onPrimary, dark ? 84 : 90)),
    '--ledger-selection-text': hex(adjust(primary, dark, dark ? .52 : .105)),
    '--ledger-flow-start': hex(mix(card, black, 32)),
    '--ledger-flow-end': hex(card),
    '--ledger-flow-highlight': hex(adjust(rgb(palette.primary), true, .68)),
    '--ledger-flow-income': hex(adjust(rgb(palette.income), true, .60)),
    '--ledger-flow-expense': hex(adjust(rgb(palette.expense), true, .60)),
    '--ledger-income': income,
    '--ledger-series-income': income,
    '--ledger-expense': expense,
    '--ledger-series-expense': expense,
  }
}
