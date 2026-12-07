import { afterEach, describe, expect, it, vi } from 'vitest'
import { classificationToneStyle as tone } from './index'

afterEach(() => vi.restoreAllMocks())

describe('classification identity presentation', () => {
  // Golden identity slots are a compatibility contract across app reloads and
  // future refactors; they are not calculated from the implementation in tests.
  it.each([
    ['category', 'food', 'var(--ledger-series-4)'],
    ['tag', 'food', 'var(--ledger-series-6)'],
    ['category', '分类🍽️', 'var(--ledger-series-3)'],
  ] as const)('maps %s/%s to its stable identity slot', (kind, id, series) => {
    expect(tone(kind, id, '#34c759')).toEqual({
      '--classification-raw': '#34c759', '--classification-series': series,
    })
  })

  it('retains the same mapping after the module is loaded afresh', async () => {
    const before = tone('category', 'catalog-history', '#34c759')
    vi.resetModules()
    const fresh = await import('./index')
    expect(fresh.classificationToneStyle('category', 'catalog-history', '#34c759')).toEqual(before)
  })

  it('does not depend on list order, names, or other entities being inserted', () => {
    const first = Object.freeze({ id: 'food', name: '历史餐饮', color: '#34C759' })
    const second = Object.freeze({ id: 'travel', name: '交通', color: '#123456' })
    const project = (rows: readonly { id: string; name: string; color: string }[]) => Object.fromEntries(rows.map(row => [row.id, tone('category', row.id, row.color)]))
    const before = project([first, second])
    const after = project([{ id: 'extra', name: '新增', color: '#abcdef' }, second, { ...first, name: '新名称' }])
    expect(after.food).toEqual(before.food)
    expect(after.travel).toEqual(before.travel)
    expect(first).toEqual({ id: 'food', name: '历史餐饮', color: '#34C759' })
  })

  it('preserves supplied raw bytes and never includes the raw color in the identity hash', () => {
    for (const raw of ['#34C759', '#34c759', '#1a2', 'rgb(10, 180, 60)', 'var(--historical-color)']) {
      expect(tone('tag', 'food', raw)).toEqual({
        '--classification-raw': raw, '--classification-series': 'var(--ledger-series-6)',
      })
    }
  })

  it('uses a semantic display fallback when a record has no color', () => {
    expect(tone('category', 'food')).toEqual({
      '--classification-raw': 'var(--ledger-text-secondary)', '--classification-series': 'var(--ledger-series-4)',
    })
    expect(tone('category', 'food', '')).toEqual(tone('category', 'food'))
  })

  it('runs without a browser and does not depend on clock or randomness', () => {
    vi.spyOn(Math, 'random').mockImplementation(() => { throw Error('presentation must be deterministic') })
    vi.spyOn(Date, 'now').mockImplementation(() => { throw Error('presentation must be timeless') })
    expect(tone('category', 'food', '#34c759')).toEqual({
      '--classification-raw': '#34c759', '--classification-series': 'var(--ledger-series-4)',
    })
  })
})
