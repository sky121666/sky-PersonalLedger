import { afterEach, describe, expect, it, vi } from 'vitest'
import { componentScript, flushWork } from '@/test/componentScript'
import { queryHarness } from '@/modules/accounts/__tests__/queryHarness'

const views: ReturnType<typeof componentScript>[] = []
afterEach(() => views.splice(0).forEach(view => view.unmount()))

async function chart(items: { category_id?: string; color: string; percentage: number; amount: number }[]) {
  const query = queryHarness()
  const view = componentScript('modules/statistics/pages/StatisticsPage.vue', ['categoryStats', 'categoryTotal', 'pieGradient', 'themedPieGradient'], {
    ...query.mocks,
    './api': { statisticsApi: {
      getOverview: async () => ({ income: 0, expense: 100, balance: -100 }),
      getCategoryStats: async () => ({ items, total: 100 }),
      getTrend: async () => ({ items: [] }),
    } },
    './useStatisticsReadingPosition': { useStatisticsReadingPosition: () => {} },
    '@/composables/useToast': { toast: { error: vi.fn() } },
  })
  views.push({ ...view, unmount: () => { view.unmount(); query.dispose() } })
  await flushWork()
  return view.entry
}

describe('statistics gradient rendering scale', () => {
  it('merges adjacent equal colors without changing the displayed financial rows', async () => {
    const rows = [
      { category_id: 'plan-a', color: '#007AFF', percentage: 40, amount: 40 },
      { category_id: 'plan-b', color: '#007AFF', percentage: 30, amount: 30 },
      { category_id: 'wallet-a', color: '#34C759', percentage: 20, amount: 20 },
      { category_id: 'wallet-b', color: '#34C759', percentage: 10, amount: 10 },
    ]
    const original = JSON.parse(JSON.stringify(rows))
    const e = await chart(rows)
    expect(e.pieGradient.value).toBe('conic-gradient(color-mix(in srgb, #007AFF 68%, var(--ledger-text)) 0% 70%, color-mix(in srgb, #34C759 68%, var(--ledger-text)) 70% 100%)')
    expect(e.categoryStats.value).toEqual(original)
    expect(e.categoryStats.value).toHaveLength(4)
    expect(e.categoryTotal.value).toBe(100)
  })

  it('preserves separate sectors when the same color occurs after another color', async () => {
    const e = await chart([
      { category_id: 'one', color: '#007AFF', percentage: 20, amount: 20 },
      { category_id: 'two', color: '#34C759', percentage: 30, amount: 30 },
      { category_id: 'three', color: '#007AFF', percentage: 50, amount: 50 },
    ])
    expect(e.pieGradient.value).toBe('conic-gradient(color-mix(in srgb, #007AFF 68%, var(--ledger-text)) 0% 50%, color-mix(in srgb, #34C759 68%, var(--ledger-text)) 50% 80%, color-mix(in srgb, #007AFF 68%, var(--ledger-text)) 80% 100%)')
  })

  it('keeps a long same-color history out of the CSS gradient while retaining all categories', async () => {
    const e = await chart(Array.from({ length: 1280 }, (_, index) => ({
      category_id: `category-${index}`,
      color: index < 640 ? '#007AFF' : '#34C759', percentage: 0.078125, amount: 1,
    })))
    expect(e.pieGradient.value.length).toBeLessThan(256)
    expect(e.pieGradient.value).toBe('conic-gradient(color-mix(in srgb, #007AFF 68%, var(--ledger-text)) 0% 50%, color-mix(in srgb, #34C759 68%, var(--ledger-text)) 50% 100%)')
    expect(e.categoryStats.value).toHaveLength(1280)
    expect(e.categoryTotal.value).toBe(1280)
    expect(e.themedPieGradient.value.match(/var\(--ledger-series-/g)).toHaveLength(1280)
    expect(e.themedPieGradient.value.match(/var\(--fp-solid\)/g)).toHaveLength(1280)
  })

  it('keeps both 50 percent identity sectors when their theme palette slots collide', async () => {
    const rows = [
      { category_id: 'category-0', color: '#00FF00', percentage: 50, amount: 50 },
      { category_id: 'category-6', color: '#FF0000', percentage: 50, amount: 50 },
    ]
    const e = await chart(rows)
    const expected = 'conic-gradient(var(--ledger-series-1) 0% 49.75%, var(--fp-solid) 49.75% 50%, var(--ledger-series-1) 50% 99.75%, var(--fp-solid) 99.75% 100%)'
    expect(e.themedPieGradient.value).toBe(expected)
    expect(e.categoryStats.value).toEqual(rows)
    const changedColors = await chart(rows.map((row, index) => ({ ...row, color: index ? '#ff9500' : '#007aff' })))
    expect(changedColors.themedPieGradient.value).toBe(expected)
  })

  it('uses the theme divider for an empty chart', async () => {
    expect((await chart([])).pieGradient.value).toBe('conic-gradient(var(--ledger-line) 0% 100%)')
  })
})
