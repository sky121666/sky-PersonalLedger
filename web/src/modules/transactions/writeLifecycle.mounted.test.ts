// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { computed, defineComponent, h, reactive } from 'vue'
import { useQuery, VueQueryPlugin } from '@tanstack/vue-query'
import { ledgerQueryClient, currentQueryIdentity } from '@/platform/query'
import { bindSessionPort } from '@/platform/session/port'
import * as queryPlatform from '@/platform/query'
import { authApi } from '@/modules/identity'
import { transactionApi } from './api'
import { templateApi } from './templateApi'
import { transactionCommands } from './commands'
import { useTransactionList } from './useTransactionList'
import { useTransactionDelete } from './useTransactionDelete'
import { useTemplateWrite } from './useTemplateWrite'
import { transactionQueries } from './index'
import { deferred } from '@/test/componentScript'

const session = reactive({ userId: 7 as number | null, sessionGeneration: 3 })
const disposals: (() => void)[] = []
beforeEach(() => {
  session.userId = 7
  session.sessionGeneration = 3
  bindSessionPort({ accessToken: 'fixture', get userId() { return session.userId }, get sessionGeneration() { return session.sessionGeneration },
    refresh: async () => false, clearSession() {}, onExpired() {} })
  vi.spyOn(transactionApi, 'getList').mockResolvedValue({ list: [], total: 0, page: 1, page_size: 20 })
  vi.spyOn(transactionApi, 'getById').mockResolvedValue({ id: 'reviewed', edit_version: 'reviewed-version' } as any)
  vi.spyOn(transactionApi, 'create').mockResolvedValue({ id: 'created' } as any)
  vi.spyOn(transactionApi, 'update').mockResolvedValue({ id: 'updated' } as any)
  vi.spyOn(transactionApi, 'delete').mockResolvedValue()
  vi.spyOn(templateApi, 'list').mockResolvedValue([])
  vi.spyOn(templateApi, 'apply').mockResolvedValue({ id: 'applied' } as any)
  vi.spyOn(authApi, 'getProfile').mockResolvedValue({ id: 7 } as any)
  vi.spyOn(queryPlatform, 'publishLedgerChange')
  sessionStorage.clear()
})
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  ledgerQueryClient.clear()
  vi.restoreAllMocks()
})

function host() {
  let list!: ReturnType<typeof useTransactionList>
  let deletion!: ReturnType<typeof useTransactionDelete>
  let application!: ReturnType<typeof useTemplateWrite>
  let templates!: { refetch: () => Promise<unknown> }
  const wrapper = mount(defineComponent({
    setup() {
      list = useTransactionList(computed(() => ({})), computed(() => ({ error: '' })), () => {})
      deletion = useTransactionDelete()
      application = useTemplateWrite()
      templates = useQuery(transactionQueries.templates(currentQueryIdentity()))
      return () => h('div', list.transactions.value.length)
    },
  }), { global: { plugins: [[VueQueryPlugin, { queryClient: ledgerQueryClient }]] } })
  disposals.push(() => wrapper.unmount())
  return { wrapper, list, deletion, application, templates }
}

describe('transaction mutation and read failure boundaries', () => {
  it('refreshes public recent/day/account list subscribers and retries only their failed reads', async () => {
    const subscriptions: { isError: { value: boolean }; refetch: () => Promise<unknown> }[] = []
    const params = [
      { page: 1, page_size: 5 },
      { page: 1, page_size: 100, start_date: '2026-11-04', end_date: '2026-11-04' },
      { page: 1, page_size: 20, account_id: 'cash' },
    ]
    const wrapper = mount(defineComponent({
      setup() {
        subscriptions.push(...params.map(parameters => useQuery(transactionQueries.list(currentQueryIdentity(), parameters))))
        return () => h('div')
      },
    }), { global: { plugins: [[VueQueryPlugin, { queryClient: ledgerQueryClient }]] } })
    disposals.push(() => wrapper.unmount())
    await flushPromises()
    expect(transactionApi.getList).toHaveBeenCalledTimes(3)
    vi.mocked(transactionApi.getList).mockRejectedValue(Error('read refresh failed'))
    const payload = {
      type: 'expense' as const, amount: 12.34, account_id: 'cash', category_id: 'food',
      transaction_date: '2026-11-04T12:00:00+08:00', idempotency_key: 'original-key',
    }
    const owner = currentQueryIdentity()
    await transactionCommands.create(owner, payload)
    await flushPromises()
    expect(transactionApi.getList).toHaveBeenCalledTimes(6)
    expect(subscriptions.every(subscription => subscription.isError.value)).toBe(true)
    expect(queryPlatform.publishLedgerChange).toHaveBeenCalledExactlyOnceWith({
      kind: 'transaction', months: ['2026-11'], accountIds: ['cash'],
    }, owner)
    await Promise.all(subscriptions.map(subscription => subscription.refetch()))
    expect(transactionApi.getList).toHaveBeenCalledTimes(9)
    expect(vi.mocked(transactionApi.getList).mock.calls.map(([parameters]) => parameters)).toEqual([...params, ...params, ...params])
    expect(transactionApi.create).toHaveBeenCalledExactlyOnceWith(payload, expect.objectContaining({ _sessionGeneration: 3 }))
  })

  it('invalidates the old/new months once and never repeats a write when the following GET fails', async () => {
    const view = host()
    await flushPromises()
    vi.mocked(transactionApi.getList).mockRejectedValue(Error('read-only refresh failed'))
    const payload = { type: 'expense' as const, amount: 12.34, account_id: 'new-account', transaction_date: '2026-11-04T12:00:00+08:00', expected_revision: 'original-version' }
    const owner = currentQueryIdentity()
    await transactionCommands.update(owner, 'original', payload, {
      transaction_date: '2026-10-04T12:00:00+08:00', account_id: 'old-account', to_account_id: 'old-destination',
    })
    await flushPromises()
    expect(queryPlatform.publishLedgerChange).toHaveBeenCalledExactlyOnceWith({
      kind: 'transaction', months: ['2026-10', '2026-11'], accountIds: ['old-account', 'old-destination', 'new-account'],
    }, owner)
    expect(transactionApi.update).toHaveBeenCalledExactlyOnceWith('original', payload, expect.objectContaining({ _sessionGeneration: 3 }))
    expect(transactionApi.getList).toHaveBeenCalledTimes(2)
    expect(view.list.loadError.value).not.toBe('')
    await view.list.loadTransactions()
    expect(transactionApi.update).toHaveBeenCalledTimes(1)
    expect(transactionApi.getList).toHaveBeenCalledTimes(3)
  })

  it('never lets an old review or a late detail reply authorize deletion in the next session', async () => {
    const view = host()
    const detail = deferred<any>()
    vi.mocked(transactionApi.getById).mockReturnValueOnce(detail.promise)
    const review = view.deletion.confirmDelete('reviewed')
    await flushPromises()
    session.userId = 8
    session.sessionGeneration++
    detail.resolve({ id: 'reviewed', edit_version: 'old-version' })
    await review
    expect(view.deletion.deleteSnapshots.value).toEqual([])
    expect(view.deletion.canDelete.value).toBe(false)
    await view.deletion.handleDelete()
    expect(transactionApi.delete).not.toHaveBeenCalled()
  })

  it('blocks unknown and stale owners before any create command', async () => {
    const owner = currentQueryIdentity()
    session.userId = null
    session.sessionGeneration++
    const payload = { type: 'expense' as const, amount: 10, account_id: 'cash', transaction_date: '2026-11-04' }
    await expect(transactionCommands.create(owner, payload)).rejects.toThrow('用户已变化')
    await expect(transactionCommands.create(currentQueryIdentity(), payload)).rejects.toThrow('用户尚未确认')
    expect(transactionApi.create).not.toHaveBeenCalled()
  })

  it('never publishes a late write result into the next owner generation', async () => {
    const result = deferred<any>()
    vi.mocked(transactionApi.create).mockReturnValueOnce(result.promise)
    const payload = {
      type: 'expense' as const, amount: 12.34, account_id: 'cash',
      transaction_date: '2026-11-04T12:00:00+08:00', idempotency_key: 'original-key',
    }
    const saving = transactionCommands.create(currentQueryIdentity(), payload)
    session.userId = 8
    session.sessionGeneration++
    result.resolve({ id: 'saved-for-7' })
    await saving
    expect(queryPlatform.publishLedgerChange).not.toHaveBeenCalled()
    expect(transactionApi.create).toHaveBeenCalledExactlyOnceWith(payload, expect.objectContaining({ _sessionGeneration: 3 }))
  })

  it('keeps template confirmation separate from later list-read retries', async () => {
    const view = host()
    await flushPromises()
    expect(await view.application.restore()).toBe(true)
    const build = () => ({ kind: 'template' as const, templateID: 'lunch', templateName: '午餐',
      payload: { amount: 25, transaction_date: '2026-11-04T12:00:00+08:00' } })
    expect(await view.application.submit(build)).toBe('success')
    vi.mocked(templateApi.list).mockRejectedValue(Error('read failed'))
    await view.templates.refetch()
    await view.templates.refetch()
    expect(templateApi.apply).toHaveBeenCalledTimes(1)
    expect(view.application.pending.value).toBeNull()
    expect(sessionStorage.getItem('personal-ledger:template-creation-write:v1:7')).toBeNull()
  })
})
