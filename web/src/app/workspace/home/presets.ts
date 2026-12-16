import type { HomePreset } from '@/contracts/generated/model'
import { createDefaultHomeLayout } from './model'

export const homePresetLabels = {
  overview: '收支概览',
  budget: '预算优先',
  transactions: '交易优先',
} as const satisfies Record<HomePreset, string>

export function isHomePreset(value: unknown): value is HomePreset {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(homePresetLabels, value)
}

// A preset is a starting layout. Never mutate the saved local widget list.
export function homePresetLayout(preset: HomePreset) {
  const layout = createDefaultHomeLayout()
  if (preset === 'overview') return layout
  const first = preset === 'budget'
    ? ['budget', 'monthly-flow', 'spending', 'transactions']
    : ['transactions', 'spending', 'monthly-flow', 'budget']
  for (const screen of ['desktop', 'mobile'] as const) {
    layout.orders[screen] = [...first, ...layout.orders[screen].filter(id => !first.includes(id))]
  }
  const hero = layout.widgets.find(widget => widget.kind === preset)!
  hero.sizes = { desktop: 'large', mobile: 'large' }
  return layout
}
