// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { VueQueryPlugin } from '@tanstack/vue-query'
import ui from '@nuxt/ui/vue-plugin'
import { bindSessionPort } from '@/platform/session/port'
import { ledgerQueryClient } from '@/platform/query'
import { useAuthStore } from '@/stores/auth'
import { authApi } from '@/modules/identity'
import { accountApi, type Account } from '@/modules/accounts'
import { categoryApi, tagApi } from '@/modules/classification'
import { familyApi } from '@/modules/family'
import { memoryDraftDatabase } from '@/test/draftDatabase'
import TransactionDialog from './TransactionDialog.vue'
import { transactionApi, type TransactionDetail } from './api'

const fixtures = vi.hoisted(() => ({ database: null as any }))
vi.mock('./draftDatabase', () => ({
  transactionDraftDatabase: {
    read: (...args: any[]) => fixtures.database.read(...args),
    scan: (...args: any[]) => fixtures.database.scan(...args),
    change: (...args: any[]) => fixtures.database.change(...args),
    changeMany: (...args: any[]) => fixtures.database.changeMany(...args),
  },
}))
vi.mock('@/design-system/components/AppDialog.vue', () => ({
  default: { props: ['title', 'busy'], template: '<section><h2>{{ title }}</h2><slot /><footer><slot name="footer" /></footer></section>' },
}))

const disposals: (() => void)[] = []
const cash = { id: 'cash', name: '现金', is_archived: false } as Account
const archived = { id: 'old', name: '历史储蓄卡', is_archived: true } as Account
beforeEach(() => {
  setActivePinia(createPinia())
  const auth = useAuthStore()
  bindSessionPort({ userId: 7, accessToken: 'fixture', get sessionGeneration() { return auth.sessionGeneration },
    refresh: async () => false, clearSession() {}, onExpired() {} })
  fixtures.database = memoryDraftDatabase().database
  sessionStorage.clear()
  vi.spyOn(authApi, 'getProfile').mockResolvedValue({ id: 7 } as any)
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [cash], total_assets: 0, total_liabilities: 0, net_assets: 0 })
  vi.spyOn(categoryApi, 'getList').mockResolvedValue([{ id: 'food', name: '餐饮', type: 'expense', icon: '', color: '' }] as any)
  vi.spyOn(tagApi, 'list').mockResolvedValue([])
  vi.spyOn(familyApi, 'listMembers').mockResolvedValue([])
  vi.spyOn(transactionApi, 'create').mockResolvedValue({ id: 'saved' } as any)
})
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  ledgerQueryClient.clear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

async function editor(editId: string | null = null) {
  const wrapper = mount(TransactionDialog, {
    props: { visible: true, editId }, attachTo: document.body,
    global: { plugins: [ui, [VueQueryPlugin, { queryClient: ledgerQueryClient }]], stubs: { FileUpload: true, DynamicIcon: true } },
  })
  disposals.push(() => wrapper.unmount())
  await flushPromises()
  return wrapper
}

describe('F19/F20/F21 transaction editor recovery', () => {
  it.each(['', '0'])('keeps invalid amount %j actionable, associates field errors and focuses the first invalid field', async value => {
    const wrapper = await editor()
    await wrapper.get('#transaction-amount').setValue(value)
    expect((wrapper.get('button[form="transaction-form"]').element as HTMLButtonElement).disabled).toBe(false)
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    const amount = wrapper.get('#transaction-amount')
    expect(amount.attributes('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(amount.element)
    expect(wrapper.get(`#${amount.attributes('aria-describedby')}`).text()).toContain('金额')
    expect(transactionApi.create).not.toHaveBeenCalled()
    await amount.setValue('10')
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    expect(document.activeElement?.getAttribute('aria-label')).toBe('选择餐饮分类')
    expect(wrapper.get('[aria-label="选择分类"]').attributes('aria-describedby')).toBeTruthy()
  })

  it('focuses identical transfer accounts after the source changes and submits only after correction', async () => {
    vi.mocked(accountApi.getList).mockResolvedValue({
      list: [cash, { ...cash, id: 'bank', name: '储蓄卡' }], total_assets: 0, total_liabilities: 0, net_assets: 0,
    })
    const wrapper = await editor()
    await wrapper.findAll('button').find(button => button.text() === '转账')!.trigger('click')
    await wrapper.get('#transaction-amount').setValue('10')
    await wrapper.get('#transaction-to-account').setValue('bank')
    await wrapper.get('#transaction-account').setValue('bank')
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('#transaction-to-account').element)
    expect(wrapper.get('#transaction-to-account').attributes('aria-invalid')).toBe('true')
    expect(transactionApi.create).not.toHaveBeenCalled()
    await wrapper.get('#transaction-account').setValue('cash')
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    expect(transactionApi.create).toHaveBeenCalledTimes(1)
    expect(vi.mocked(transactionApi.create).mock.calls[0]![0]).toMatchObject({ type: 'transfer', amount: 10, account_id: 'cash', to_account_id: 'bank' })
  })

  it('shows failed account loading rather than a false empty state and never replaces the draft on retry', async () => {
    vi.mocked(accountApi.getList).mockRejectedValueOnce(undefined)
      .mockResolvedValueOnce({ list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 })
    const wrapper = await editor()
    expect(wrapper.text()).toContain('账户加载失败')
    expect(wrapper.text()).not.toContain('暂无可用账户')
    expect((wrapper.get('button[form="transaction-form"]').element as HTMLButtonElement).disabled).toBe(true)
    await wrapper.get('#transaction-amount').setValue('10')
    await wrapper.findAll('button').find(button => button.text() === '重试账户')!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('账户加载失败')
    expect(wrapper.text()).toContain('暂无可用账户')
    expect((wrapper.get('#transaction-account').element as HTMLSelectElement).value).toBe('')
    expect((wrapper.get('#transaction-amount').element as HTMLInputElement).value).toBe('10')
  })

  it('distinguishes a failed required option from a successful empty result and retries without resetting input', async () => {
    vi.mocked(categoryApi.getList).mockRejectedValueOnce(Error('fixture offline')).mockResolvedValueOnce([])
    const wrapper = await editor()
    await wrapper.get('#transaction-amount').setValue('12.34')
    await wrapper.get('#transaction-remark').setValue('仍保留输入')
    const retry = wrapper.findAll('button').find(button => button.text() === '重试分类')
    expect(retry?.exists()).toBe(true)
    expect(wrapper.text()).toContain('分类加载失败')
    expect(wrapper.text()).not.toContain('暂无支出分类')
    await retry!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('分类加载失败')
    expect(wrapper.text()).toContain('暂无支出分类')
    expect((wrapper.get('#transaction-amount').element as HTMLInputElement).value).toBe('12.34')
    expect((wrapper.get('#transaction-remark').element as HTMLInputElement).value).toBe('仍保留输入')
    expect(transactionApi.create).not.toHaveBeenCalled()
  })

  it.each(['tags', 'familyMembers'] as const)('exposes failed optional %s with retry without inventing an empty state', async source => {
    if (source === 'tags') vi.mocked(tagApi.list).mockRejectedValueOnce(Error('offline'))
    else vi.mocked(familyApi.listMembers).mockRejectedValueOnce(Error('offline'))
    const wrapper = await editor()
    expect(wrapper.text()).toContain(source === 'tags' ? '标签加载失败' : '成员加载失败')
    const retry = wrapper.findAll('button').find(button => button.text() === (source === 'tags' ? '重试标签' : '重试成员'))
    expect(retry?.exists()).toBe(true)
    await retry!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain(source === 'tags' ? '标签加载失败' : '成员加载失败')
  })

  it('can confirm an unknown original request unchanged even when required option reads fail on reopening', async () => {
    vi.mocked(transactionApi.create).mockRejectedValueOnce(Error('response lost')).mockResolvedValueOnce({ id: 'confirmed' } as any)
    const wrapper = await editor()
    await wrapper.get('#transaction-amount').setValue('12.34')
    await wrapper.get('#transaction-remark').setValue('原请求备注')
    await wrapper.get('[aria-label="选择餐饮分类"]').trigger('click')
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    const original = structuredClone(vi.mocked(transactionApi.create).mock.calls[0]![0])
    vi.mocked(accountApi.getList).mockRejectedValue(Error('offline'))
    vi.mocked(categoryApi.getList).mockRejectedValue(Error('offline'))
    await wrapper.setProps({ visible: false })
    await ledgerQueryClient.invalidateQueries()
    await wrapper.setProps({ visible: true })
    await flushPromises()
    expect(wrapper.text()).toContain('账户加载失败')
    expect(wrapper.text()).toContain('分类加载失败')
    expect((wrapper.get('button[form="transaction-form"]').element as HTMLButtonElement).disabled).toBe(false)
    expect(wrapper.get('fieldset').attributes('disabled')).toBeDefined()
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    expect(vi.mocked(transactionApi.create).mock.calls.map(call => call[0])).toEqual([original, original])
    expect(wrapper.emitted('success')).toHaveLength(1)
  })

  it.each(['expense', 'transfer'] as const)('retains original archived %s account IDs and the edit revision without making other archived accounts selectable', async type => {
    vi.mocked(accountApi.getList).mockResolvedValue({
      list: [cash, archived, { ...archived, id: 'other-old', name: '其他归档卡' }],
      total_assets: 0, total_liabilities: 0, net_assets: 0,
    })
    const detail = {
      id: 'history', user_id: 7, type, amount: 10, account_id: 'old', to_account_id: type === 'transfer' ? 'missing' : null,
      category_id: type === 'expense' ? 'food' : null, transaction_date: '2025-11-04T10:00:00+08:00',
      remark: '原备注', images: '["kept.pdf"]', tags: '[]', source: 'manual', edit_version: 'original-version',
      account: { id: 'old', name: '历史储蓄卡' }, to_account: type === 'transfer' ? { id: 'missing', name: '原转入卡' } : undefined,
    } as TransactionDetail
    vi.spyOn(transactionApi, 'getById').mockResolvedValue(detail)
    const update = vi.spyOn(transactionApi, 'update').mockResolvedValue(detail)
    const wrapper = await editor('history')
    const source = wrapper.get('#transaction-account')
    expect((source.element as HTMLSelectElement).value).toBe('old')
    expect(source.text()).toContain('历史储蓄卡（已归档）')
    expect(source.text()).not.toContain('其他归档卡')
    if (type === 'transfer') {
      const destination = wrapper.get('#transaction-to-account')
      expect((destination.element as HTMLSelectElement).value).toBe('missing')
      expect(destination.text()).toContain('原转入卡（不可用）')
    }
    await wrapper.get('#transaction-remark').setValue('仅改备注')
    await wrapper.get('#transaction-form').trigger('submit')
    await flushPromises()
    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]![1]).toMatchObject({
      account_id: 'old', expected_revision: 'original-version', remark: '仅改备注', images: '["kept.pdf"]',
      ...(type === 'transfer' ? { to_account_id: 'missing' } : { category_id: 'food' }),
    })
  })
})
