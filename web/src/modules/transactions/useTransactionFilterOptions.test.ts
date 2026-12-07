import { computed, effectScope, ref, createApp } from 'vue'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { createLedgerQueryClient } from '@/platform/query/client'
import { bindSessionPort } from '@/platform/session/port'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TransactionListFilters } from './transactionListParams'
import { filterChoices, useTransactionFilterOptions } from './useTransactionFilterOptions'
import { accountApi } from '@/modules/accounts'
import { categoryApi, tagApi } from '@/modules/classification'
import { familyApi } from '@/modules/family'

vi.mock('@/modules/accounts/api', () => ({
  accountApi: { getList: vi.fn() },
}))
vi.mock('@/modules/classification/categoryApi', () => ({
  categoryApi: { getList: vi.fn() },
}))
vi.mock('@/modules/classification/tagApi', () => ({
  tagApi: { list: vi.fn() },
}))
vi.mock('@/modules/family/api', () => ({ familyApi: { listMembers: vi.fn() } }))

beforeEach(() => {
  vi.mocked(accountApi.getList).mockResolvedValue({ list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 })
  vi.mocked(categoryApi.getList).mockResolvedValue([])
  vi.mocked(tagApi.list).mockResolvedValue([])
  vi.mocked(familyApi.listMembers).mockResolvedValue([])
})
afterEach(() => vi.resetAllMocks())

function filterScope() {
  const scope = effectScope()
  const client = createLedgerQueryClient()
  const app = createApp({})
  app.use(VueQueryPlugin, { queryClient: client })
  bindSessionPort({ userId: 1, sessionGeneration: 0, accessToken: 'fixture', refresh: async () => false, clearSession() {}, onExpired() {} })
  return {
    run: <T>(work: () => T) => app.runWithContext(() => scope.run(work)),
    stop: () => { scope.stop(); client.clear(); client.unmount() },
  }
}

describe('transaction filter choices retain the applied query identity', () => {
  it('preserves custom icons without changing category IDs or exact tag names', async () => {
    const scope = filterScope()
    vi.mocked(categoryApi.getList).mockResolvedValue([
      { id: 'food', name: '餐饮', type: 'expense', icon: 'mdi:food', color: '' },
      { id: 'legacy', name: '星标', type: 'expense', icon: '★', color: '' },
    ] as any)
    vi.mocked(tagApi.list).mockResolvedValue([{ name: '周末 & 聚餐+#', icon: 'twemoji:automobile' }] as any)
    try {
      const { state, load } = scope.run(() => useTransactionFilterOptions(computed(() => ({}))))!
      await load()
      expect(state.choices.category_id).toEqual([
        { value: 'food', label: '餐饮', detail: '支出', icon: 'mdi:food' },
        { value: 'legacy', label: '星标', detail: '支出', icon: '★' },
      ])
      expect(filterChoices(state, 'tag_name')[1]).toEqual({ value: '周末 & 聚餐+#', label: '周末 & 聚餐+#', icon: 'twemoji:automobile' })
      expect(familyApi.listMembers).toHaveBeenCalledWith(expect.objectContaining({
        _sessionGeneration: 0, signal: expect.any(AbortSignal),
      }))
    } finally { scope.stop() }
  })
  it('keeps missing references selectable without inserting them into the available choices', () => {
    const scope = filterScope()
    try {
      const { state } = scope.run(() => useTransactionFilterOptions(computed(() => ({}))))!
      state.choices.account_id = [{ value: 'bank', label: '日常银行卡' }]
      expect(filterChoices(state, 'account_id', 'retired')).toEqual([
        { value: '', label: '全部' },
        { value: 'bank', label: '日常银行卡' },
        { value: 'retired', label: '原筛选（retired）', detail: '当前选项中不可用，仍保留此筛选' },
      ])
      expect(state.choices.account_id).toEqual([{ value: 'bank', label: '日常银行卡' }])
    } finally { scope.stop() }
  })

  it('distinguishes unassigned and uncategorized from an unrestricted query', () => {
    const scope = filterScope()
    try {
      const { state } = scope.run(() => useTransactionFilterOptions(computed(() => ({}))))!
      expect(filterChoices(state, 'member_id', '$none')).toEqual([
        { value: '', label: '全部' }, { value: '$none', label: '未归属' },
      ])
      expect(filterChoices(state, 'category_id', '$none')).toEqual([
        { value: '', label: '全部' }, { value: '$none', label: '未分类' },
      ])
      const tags = filterChoices(state, 'tag_name', '周末&聚餐')
      expect(tags[tags.length - 1]?.label).toBe('周末&聚餐')
    } finally { scope.stop() }
  })

  it('resolves labels reactively without changing identifiers or omitting unavailable references', () => {
    const scope = filterScope()
    try {
      const applied = ref<TransactionListFilters>({ type: 'expense', account_id: 'bank', unassigned_member: true, keyword: '采购' })
      const { state, description } = scope.run(() => useTransactionFilterOptions(computed(() => applied.value)))!
      expect(description.value).toBe('支出 · 账户：原筛选（bank） · 未归属 · 搜索：采购')
      state.choices.account_id = [{ value: 'bank', label: '旧银行卡', detail: '已归档' }]
      expect(description.value).toBe('支出 · 账户：旧银行卡 · 未归属 · 搜索：采购')
      expect(applied.value).toEqual({ type: 'expense', account_id: 'bank', unassigned_member: true, keyword: '采购' })
    } finally { scope.stop() }
  })
})
