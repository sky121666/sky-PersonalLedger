// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, reactive } from 'vue'
import { useQuery, VueQueryPlugin } from '@tanstack/vue-query'
import { bindSessionPort } from '@/platform/session/port'
import { currentQueryIdentity, ledgerQueryClient, ledgerQueryKey } from '@/platform/query'
import * as queryPlatform from '@/platform/query'
import { accountApi, accountQueries, useAccounts, type AccountListResponse } from '@/modules/accounts'
import { deferred } from '@/test/componentScript'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import { debtApi, lendingApi, reminderApi, liabilityQueries, useDebtWorkspace, useReminderReads, useLendingReads, debtCommands, reminderCommands, lendingCommands, createPendingRepayment } from './index'
import type { DebtOperationDetails } from './debtApi'

const session = reactive({ userId: 7 as number | null, sessionGeneration: 3 })
const disposals: (() => void)[] = []
const capabilities = { contract_version: 1, multiple_plans: true, explicit_allocation: true, reversal: true,
  managed_accounts: 'new_accounts_only', external_cash_interest: false, operation_history: true }

beforeEach(() => {
  session.userId = 7
  session.sessionGeneration = 3
  bindSessionPort({ accessToken: 'fixture', get userId() { return session.userId },
    get sessionGeneration() { return session.sessionGeneration },
    refresh: async () => true, clearSession() {}, onExpired() {} })
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 })
  vi.spyOn(debtApi, 'capabilities').mockResolvedValue(capabilities)
  vi.spyOn(debtApi, 'plans').mockResolvedValue([])
  vi.spyOn(debtApi, 'operations').mockResolvedValue([])
  vi.spyOn(reminderApi, 'getList').mockResolvedValue([])
  vi.spyOn(reminderApi, 'getDebtSummary').mockResolvedValue({} as never)
  vi.spyOn(lendingApi, 'list').mockResolvedValue([])
  vi.spyOn(lendingApi, 'getSummary').mockResolvedValue({} as never)
})

afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  ledgerQueryClient.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
})

function host(debtOnly = false, accountId = '') {
  let workspace!: ReturnType<typeof useDebtWorkspace>
  let reminders: ReturnType<typeof useReminderReads> | undefined
  let lendings: ReturnType<typeof useLendingReads> | undefined
  const wrapper = mount(defineComponent({
    setup() {
      workspace = useDebtWorkspace()
      void workspace.loadData(accountId)
      if (!debtOnly) {
        reminders = useReminderReads()
        lendings = useLendingReads()
      }
      return () => h('div', `${workspace.plans.value.length}/${reminders?.data.value?.reminders.length ?? 0}/${lendings?.data.value?.lendings.length ?? 0}`)
    },
  }), { global: { plugins: [[VueQueryPlugin, { queryClient: ledgerQueryClient }]] } })
  disposals.push(() => wrapper.unmount())
  return { wrapper, workspace, reminders, lendings }
}

function readHost<Result>(setup: () => Result) {
  let result!: Result
  const wrapper = mount(defineComponent({
    setup() {
      result = setup()
      return () => h('div')
    },
  }), { global: { plugins: [[VueQueryPlugin, { queryClient: ledgerQueryClient }]] } })
  disposals.push(() => { if (wrapper.exists()) wrapper.unmount() })
  return { result, wrapper }
}

function accountResponse(name = '现金', includeArchived = false): AccountListResponse {
  const active = { id: 'cash', name, type: 'cash' as const, initial_balance: 100, current_balance: 100,
    is_archived: false, icon: 'banknote', color: '#123456', sort_order: 0, total_paid: 0 }
  return { list: [active, ...(includeArchived ? [{ ...active, id: 'archived', name: '历史账户', is_archived: true }] : [])],
    total_assets: includeArchived ? 200 : 100, total_liabilities: 0, net_assets: includeArchived ? 200 : 100 }
}

function operationDetails(id = 'receipt', reversed = false): DebtOperationDetails {
  return {
    operation: { id, kind: 'payment', account_id: 'card', standalone_plan_id: null, source_account_id: 'cash',
      source_kind: 'account', amount: 100, unapplied_amount: 100, unplanned_payment: 0, payment_id: null,
      reversal_of: null, reversed_by: reversed ? 'reversal' : null, occurred_at: '2026-11-01T00:00:00Z',
      created_at: '2026-11-01T00:00:00Z' },
    allocations: [], account_effects: [], transactions: [], unallocated_amount: reversed ? 0 : 100, active_allocations: [],
  }
}

describe('负债模块真实 Query 挂载', () => {
  it('账户页、提醒和借贷共用账户查询，归档范围独立且改名立即投影', async () => {
    vi.mocked(accountApi.getList).mockImplementation(async includeArchived => accountResponse('现金', includeArchived))
    const identity = currentQueryIdentity()
    await ledgerQueryClient.fetchQuery(accountQueries.list(identity, false))
    const view = host()
    await flushPromises()
    expect(vi.mocked(accountApi.getList).mock.calls.filter(([includeArchived]) => !includeArchived)).toHaveLength(1)
    expect(vi.mocked(accountApi.getList).mock.calls.filter(([includeArchived]) => includeArchived)).toHaveLength(1)
    expect(view.reminders!.data.value?.accounts.map(account => account.id)).toEqual(['cash'])
    expect(view.lendings!.data.value?.accounts.map(account => account.id)).toEqual(['cash'])
    expect(view.workspace.accounts.value.map(account => account.id)).toEqual(['cash', 'archived'])
    ledgerQueryClient.setQueryData(accountQueries.list(identity, false).queryKey, accountResponse('更名后的现金'))
    await flushPromises()
    expect(view.reminders!.data.value?.accounts[0]?.name).toBe('更名后的现金')
    expect(view.lendings!.data.value?.accounts[0]?.name).toBe('更名后的现金')
    expect(view.workspace.accounts.value[0]?.name).toBe('现金')
    expect(accountApi.getList).toHaveBeenCalledTimes(2)
  })

  it('账户首次失败仍保留提醒与汇总，重试只读取失败来源', async () => {
    vi.mocked(accountApi.getList).mockRejectedValueOnce(Error('账户暂不可用')).mockResolvedValue(accountResponse())
    const reminder = { id: 'reminder', name: '原提醒', loan_type: 'credit_card' as const, payment_day: 15,
      advance_days: 3, total_paid: 0, interest_paid: 0, is_enabled: true, color: '#123456',
      remark: '', evidence: '', created_at: '2026-11-01T00:00:00Z' }
    vi.mocked(reminderApi.getList).mockResolvedValue([reminder])
    vi.mocked(reminderApi.getDebtSummary).mockResolvedValue({ total_debt: 100, total_paid: 0, total_principal: 100,
      progress: 0, active_loans: 1, paid_off_loans: 0, next_payment_day: 15, next_payment_name: '原提醒', days_until_next: 8 })
    const view = readHost(useReminderReads).result
    await flushPromises()
    expect(view.data.value?.reminders.map(row => row.id)).toEqual(['reminder'])
    expect(view.data.value?.summary?.total_debt).toBe(100)
    expect(view.error.value?.message).toBe('账户暂不可用')
    expect((await view.refresh()).error).toBeNull()
    await flushPromises()
    expect(view.data.value?.accounts[0]?.id).toBe('cash')
    expect(reminderApi.getList).toHaveBeenCalledTimes(1)
    expect(reminderApi.getDebtSummary).toHaveBeenCalledTimes(1)
    expect(accountApi.getList).toHaveBeenCalledTimes(2)
  })

  it('借贷汇总失败时保留列表与账户，重试不重新读取成功来源', async () => {
    vi.mocked(accountApi.getList).mockResolvedValue(accountResponse())
    vi.mocked(lendingApi.getSummary).mockRejectedValueOnce(Error('汇总暂不可用')).mockResolvedValue({
      total_lend_out: 100, total_borrow_in: 0, active_lend_out: 1, active_borrow_in: 0, settled_lend_out: 0,
      settled_borrow_in: 0, total_receivable: 100, total_payable: 0, net_lending: 100,
    })
    const view = readHost(useLendingReads).result
    await flushPromises()
    expect(view.data.value?.accounts[0]?.id).toBe('cash')
    expect(view.data.value?.lendings).toEqual([])
    expect(view.error.value?.message).toBe('汇总暂不可用')
    await view.refresh()
    await flushPromises()
    expect(view.data.value?.summary?.total_receivable).toBe(100)
    expect(lendingApi.list).toHaveBeenCalledTimes(1)
    expect(accountApi.getList).toHaveBeenCalledTimes(1)
    expect(lendingApi.getSummary).toHaveBeenCalledTimes(2)
  })

  it('分期工作区失败重试不重读已过期的成功账户来源', async () => {
    vi.mocked(accountApi.getList).mockResolvedValue(accountResponse('保留的账户', true))
    const view = host(true)
    await flushPromises()
    const key = accountQueries.list(currentQueryIdentity(), true).queryKey
    ledgerQueryClient.setQueryData(key, accountResponse('保留的账户', true), { updatedAt: Date.now() - 20_000 })
    vi.mocked(debtApi.plans).mockRejectedValueOnce(Error('分期暂不可用')).mockResolvedValue([])
    await ledgerQueryClient.invalidateQueries({ queryKey: liabilityQueries.workspace(currentQueryIdentity()).queryKey })
    await flushPromises()
    expect(view.workspace.loadError.value).toBe('分期暂不可用')
    expect(view.workspace.accounts.value.map(account => account.name)).toEqual(['保留的账户', '历史账户'])
    expect(accountApi.getList).toHaveBeenCalledTimes(1)
    await view.workspace.loadData()
    await flushPromises()
    expect(view.workspace.loadError.value).toBe('')
    expect(view.workspace.canWrite.value).toBe(true)
    expect(view.workspace.accounts.value.map(account => account.name)).toEqual(['保留的账户', '历史账户'])
    expect(accountApi.getList).toHaveBeenCalledTimes(1)
    expect(debtApi.plans).toHaveBeenCalledTimes(3)
  })

  it('分期账户失败重试只恢复账户，不重读成功工作区', async () => {
    vi.mocked(accountApi.getList).mockRejectedValue(Error('账户暂不可用'))
    const view = host(true)
    await flushPromises()
    expect(view.workspace.loadError.value).toBe('账户暂不可用')
    expect(view.workspace.hasLoaded.value).toBe(true)
    expect(view.workspace.canWrite.value).toBe(false)
    expect(debtApi.plans).toHaveBeenCalledTimes(1)
    const initialAccountRequests = vi.mocked(accountApi.getList).mock.calls.length
    vi.mocked(accountApi.getList).mockResolvedValue(accountResponse())
    await view.workspace.loadData()
    await flushPromises()
    expect(view.workspace.loadError.value).toBe('')
    expect(view.workspace.accounts.value[0]?.name).toBe('现金')
    expect(view.workspace.canWrite.value).toBe(true)
    expect(accountApi.getList).toHaveBeenCalledTimes(initialAccountRequests + 1)
    expect(debtApi.plans).toHaveBeenCalledTimes(1)
  })

  it('关闭提醒订阅不会取消账户页仍在使用的在途账户读取', async () => {
    const pending = deferred<AccountListResponse>()
    vi.mocked(accountApi.getList).mockReturnValue(pending.promise)
    const accounts = readHost(() => useAccounts(false)).result
    const reminder = readHost(useReminderReads)
    await flushPromises()
    const signal = vi.mocked(accountApi.getList).mock.calls[0]![1]!.signal!
    reminder.wrapper.unmount()
    expect(signal.aborted).toBe(false)
    pending.resolve(accountResponse('共享账户'))
    await flushPromises()
    expect(accounts.data.value?.list[0]?.name).toBe('共享账户')
    expect(accountApi.getList).toHaveBeenCalledTimes(1)
  })

  it('已打开凭证随同 owner 领域失效重新读取，不继续展示撤销前状态', async () => {
    vi.spyOn(debtApi, 'details').mockResolvedValueOnce(operationDetails()).mockResolvedValue(operationDetails('receipt', true))
    const view = host(true)
    await flushPromises()
    await view.workspace.openOperation('receipt')
    expect(view.workspace.detail.value?.unallocated_amount).toBe(100)
    await queryPlatform.invalidateLedgerChange(ledgerQueryClient, currentQueryIdentity(), { kind: 'debt' })
    await flushPromises()
    expect(view.workspace.detail.value?.operation.reversed_by).toBe('reversal')
    expect(view.workspace.detail.value?.unallocated_amount).toBe(0)
    expect(debtApi.details).toHaveBeenCalledTimes(2)
    view.workspace.closeOperation()
    await queryPlatform.invalidateLedgerChange(ledgerQueryClient, currentQueryIdentity(), { kind: 'debt' })
    expect(view.workspace.detail.value).toBeNull()
    expect(debtApi.details).toHaveBeenCalledTimes(2)
  })

  it('身份切换立即隐藏旧账户和凭证，不替新用户请求旧凭证', async () => {
    vi.mocked(accountApi.getList).mockResolvedValue(accountResponse())
    vi.spyOn(debtApi, 'details').mockResolvedValue(operationDetails())
    const view = host()
    await flushPromises()
    await view.workspace.openOperation('receipt')
    expect(view.reminders!.data.value?.accounts[0]?.id).toBe('cash')
    session.userId = 8
    session.sessionGeneration += 1
    expect(view.workspace.detail.value).toBeNull()
    expect(view.reminders!.data.value?.accounts ?? []).toEqual([])
    expect(view.lendings!.data.value?.accounts ?? []).toEqual([])
    await flushPromises()
    expect(debtApi.details).toHaveBeenCalledTimes(1)
  })

  it('凭证刷新失败保留缓存，但不把旧凭证作为可操作详情返回，重试后恢复', async () => {
    vi.spyOn(debtApi, 'details').mockResolvedValueOnce(operationDetails())
      .mockRejectedValueOnce(Error('凭证暂不可用')).mockResolvedValue(operationDetails('receipt', true))
    const view = host(true)
    await flushPromises()
    await view.workspace.openOperation('receipt')
    await queryPlatform.invalidateLedgerChange(ledgerQueryClient, currentQueryIdentity(), { kind: 'debt' })
    await flushPromises()
    expect(view.workspace.detailError.value).toBe('凭证暂不可用')
    expect(view.workspace.detail.value).toBeNull()
    expect(ledgerQueryClient.getQueryData(liabilityQueries.operation(currentQueryIdentity(), 'receipt').queryKey)?.unallocated_amount).toBe(100)
    await view.workspace.openOperation('receipt')
    expect(view.workspace.detailError.value).toBe('')
    expect(view.workspace.detail.value?.operation.reversed_by).toBe('reversal')
    expect(view.workspace.detail.value?.unallocated_amount).toBe(0)
  })

  it('公开 query options 与实际工作区共享缓存，读取携带取消和会话信息', async () => {
    const view = host()
    await flushPromises()
    const identity = currentQueryIdentity()
    const result = await ledgerQueryClient.fetchQuery(liabilityQueries.reminders(identity))
    expect(result).toEqual(view.reminders!.data.value?.reminders)
    expect(reminderApi.getList).toHaveBeenCalledTimes(1)
    expect(reminderApi.getList).toHaveBeenCalledWith(undefined, expect.objectContaining({
      signal: expect.any(AbortSignal), _sessionGeneration: 3,
    }))
    expect(view.workspace.hasLoaded.value).toBe(true)
  })

  it('未确认用户时，不派发自动或手动读取', async () => {
    session.userId = null
    host()
    await flushPromises()
    expect(debtApi.capabilities).not.toHaveBeenCalled()
    expect(reminderApi.getList).not.toHaveBeenCalled()
    expect(lendingApi.list).not.toHaveBeenCalled()
    await expect(ledgerQueryClient.fetchQuery(liabilityQueries.lendings(currentQueryIdentity()))).rejects.toThrow(/用户/)
    expect(lendingApi.list).not.toHaveBeenCalled()
  })

  it('能力缺失时不读取分期数据，也不开放写入', async () => {
    vi.mocked(debtApi.capabilities).mockRejectedValue({ status: 404 })
    const view = host(true)
    await flushPromises()
    expect(view.workspace.supported.value).toBe(false)
    expect(view.workspace.canWrite.value).toBe(false)
    expect(view.workspace.hasLoaded.value).toBe(true)
    expect(view.workspace.loadError.value).toBe('')
    expect(accountApi.getList).not.toHaveBeenCalled()
    expect(debtApi.plans).not.toHaveBeenCalled()
  })

  it.each([404, 409])('续期 HTTP %s 不降级为分期能力缺失，保留读取错误并允许重试', async status => {
    const failure = new SessionUnavailableError(status)
    vi.mocked(debtApi.capabilities).mockRejectedValue(failure)
    const view = host(true)
    await flushPromises()
    expect(view.workspace.hasLoaded.value).toBe(false)
    expect(view.workspace.loadError.value).toBe(failure.message)
    expect(view.workspace.canWrite.value).toBe(false)
    expect(accountApi.getList).not.toHaveBeenCalled()
    expect(debtApi.plans).not.toHaveBeenCalled()
    await expect(ledgerQueryClient.fetchQuery(liabilityQueries.workspace(currentQueryIdentity()))).rejects.toBe(failure)
    vi.mocked(debtApi.capabilities).mockResolvedValue(capabilities)
    await view.workspace.loadData()
    await flushPromises()
    expect(view.workspace.hasLoaded.value).toBe(true)
    expect(view.workspace.loadError.value).toBe('')
    expect(view.workspace.canWrite.value).toBe(true)
  })

  it.each([404, 409])('首次分期写入遇到续期 HTTP %s 保留原 key/payload 并用原请求重试', async status => {
    const send = vi.spyOn(debtApi, 'send').mockRejectedValueOnce(new SessionUnavailableError(status)).mockResolvedValueOnce({} as never)
    const view = host(true)
    await flushPromises()
    const command = { kind: 'payment' as const, target: 'card', payload: { account_id: 'card', amount: 10,
      source_kind: 'account' as const, source_account_id: 'cash', allocations: [], unplanned_amount: 10, unapplied_amount: 0 } }
    expect(await view.workspace.execute(command)).toBe(false)
    const raw = sessionStorage.getItem('personal-ledger:debt-write:v1:7')
    expect(raw).not.toBeNull()
    const original = JSON.parse(raw!)
    expect(original).toMatchObject({ kind: 'payment', target: 'card', payload: command.payload, attempt: 1 })
    expect(view.workspace.pending.value).toMatchObject({ key: original.key, payload: original.payload, attempt: 1 })
    expect(view.workspace.canWrite.value).toBe(false)
    expect(send).toHaveBeenCalledTimes(1)
    command.payload.amount = 99
    expect(await view.workspace.execute()).toBe(true)
    await flushPromises()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1]![1]).toBe(send.mock.calls[0]![1])
    expect(JSON.stringify(send.mock.calls[1]![0].payload)).toBe(JSON.stringify(send.mock.calls[0]![0].payload))
    expect(send.mock.calls[1]![0]).toMatchObject({ key: original.key, payload: original.payload, attempt: 2 })
    expect(sessionStorage.getItem('personal-ledger:debt-write:v1:7')).toBeNull()
  })

  it('切换用户丢弃旧账户迟到的借贷读取', async () => {
    const old = deferred()
    vi.mocked(lendingApi.list).mockReturnValueOnce(old.promise).mockResolvedValue([{ id: 'new-owner' }] as never)
    const view = host()
    await flushPromises()
    session.userId = 8
    session.sessionGeneration += 1
    await flushPromises()
    old.resolve([{ id: 'old-owner' }])
    await flushPromises()
    expect(view.lendings!.data.value?.lendings.map(row => row.id)).toEqual(['new-owner'])
  })

  it.each(['debt', 'reminder', 'lending'] as const)('%s 专用命令刷新实际财务订阅，保留其他用户与非财务缓存', async kind => {
    const publish = vi.spyOn(queryPlatform, 'publishLedgerChange')
    vi.spyOn(debtApi, 'send').mockResolvedValue({} as never)
    vi.spyOn(reminderApi, 'update').mockResolvedValue({} as never)
    vi.spyOn(lendingApi, 'create').mockResolvedValue({} as never)
    host()
    await flushPromises()
    const identity = currentQueryIdentity()
    const unrelated = ledgerQueryKey(identity, 'inventory', 'list')
    const otherOwner = ledgerQueryKey({ ...identity, userId: 9 }, 'reminders', 'workspace')
    ledgerQueryClient.setQueryData(unrelated, ['unchanged'])
    ledgerQueryClient.setQueryData(otherOwner, ['private'])
    if (kind === 'debt') await debtCommands.send({ kind: 'payment', target: 'card', payload: { amount: 10,
      account_id: 'card', source_kind: 'account', source_account_id: 'cash', allocations: [],
      unplanned_amount: 10, unapplied_amount: 0 }, key: 'original-key' }, 7)
    else if (kind === 'reminder') await reminderCommands.update('reminder', { name: '已改名' })
    else await lendingCommands.create({ type: 'lend_out', contact_name: '模拟联系人', principal: 10,
      lend_date: '2026-11-04T01:00:00Z', account_id: 'cash', idempotency_key: 'original-key', create_transaction: true })
    await flushPromises()
    expect(publish).toHaveBeenCalledExactlyOnceWith(kind === 'debt'
      ? { kind: 'debt', accountIds: ['card', 'cash'] }
      : kind === 'reminder' ? { kind: 'reminder' } : { kind: 'lending', accountIds: ['cash'] })
    expect(reminderApi.getList).toHaveBeenCalledTimes(2)
    expect(debtApi.plans).toHaveBeenCalledTimes(2)
    expect(lendingApi.list).toHaveBeenCalledTimes(2)
    expect(ledgerQueryClient.getQueryState(unrelated)?.isInvalidated).toBe(false)
    expect(ledgerQueryClient.getQueryState(otherOwner)?.isInvalidated).toBe(false)
  })

  it('失败写入不使当前查询失效', async () => {
    vi.spyOn(reminderApi, 'update').mockRejectedValue(Error('保存失败'))
    host()
    await flushPromises()
    await expect(reminderCommands.update('reminder', { name: '草稿' })).rejects.toThrow('保存失败')
    await flushPromises()
    expect(reminderApi.getList).toHaveBeenCalledTimes(1)
    expect(lendingApi.list).toHaveBeenCalledTimes(1)
  })

  it('提醒还款同时刷新付款账户及已关联负债账户的分期订阅', async () => {
    vi.spyOn(reminderApi, 'recordPayment').mockResolvedValue({ account_id: 'card' } as never)
    host(true, 'card')
    await flushPromises()
    const pending = createPendingRepayment('reminder', 'linked-reminder', { amount: 10, accountId: 'cash', principal: 10, interest: 0 })
    await reminderCommands.repay('linked-reminder', pending)
    await flushPromises()
    expect(debtApi.plans).toHaveBeenCalledTimes(2)
  })

  it('首页 summary 订阅复用工作区缓存，并随专用命令刷新到新值', async () => {
    vi.spyOn(reminderApi, 'update').mockResolvedValue({} as never)
    vi.mocked(reminderApi.getDebtSummary).mockResolvedValueOnce({ total_debt: 100 } as never).mockResolvedValue({ total_debt: 80 } as never)
    vi.mocked(lendingApi.getSummary).mockResolvedValueOnce({ total_receivable: 40 } as never).mockResolvedValue({ total_receivable: 30 } as never)
    const identity = currentQueryIdentity()
    await ledgerQueryClient.fetchQuery(liabilityQueries.reminderSummary(identity))
    await ledgerQueryClient.fetchQuery(liabilityQueries.lendingSummary(identity))
    const view = host()
    const home = mount(defineComponent({
      setup() {
        const reminder = useQuery(liabilityQueries.reminderSummary(identity))
        const lending = useQuery(liabilityQueries.lendingSummary(identity))
        return () => h('div', `${reminder.data.value?.total_debt}/${lending.data.value?.total_receivable}`)
      },
    }), { global: { plugins: [[VueQueryPlugin, { queryClient: ledgerQueryClient }]] } })
    disposals.push(() => home.unmount())
    await flushPromises()
    expect(home.text()).toBe('100/40')
    expect(reminderApi.getDebtSummary).toHaveBeenCalledTimes(1)
    expect(lendingApi.getSummary).toHaveBeenCalledTimes(1)
    await reminderCommands.update('reminder', { name: '更新提醒' })
    await flushPromises()
    expect(home.text()).toBe('80/30')
    expect(view.reminders!.data.value?.summary?.total_debt).toBe(80)
    expect(view.lendings!.data.value?.summary?.total_receivable).toBe(30)
    expect(reminderApi.getDebtSummary).toHaveBeenCalledTimes(2)
    expect(lendingApi.getSummary).toHaveBeenCalledTimes(2)
  })

  it('首页 summary 读取使用各自身份缓存，未登录身份不能手动触发请求', async () => {
    const identity = currentQueryIdentity()
    const previous = liabilityQueries.reminderSummary(identity)
    await ledgerQueryClient.fetchQuery(previous)
    session.userId = 8
    session.sessionGeneration += 1
    vi.mocked(reminderApi.getDebtSummary).mockResolvedValue({ total_debt: 8 } as never)
    const current = liabilityQueries.reminderSummary(currentQueryIdentity())
    expect(await ledgerQueryClient.fetchQuery(current)).toEqual({ total_debt: 8 })
    expect(ledgerQueryClient.getQueryData(previous.queryKey)).toEqual({})
    session.userId = null
    await expect(ledgerQueryClient.fetchQuery(liabilityQueries.reminderSummary(currentQueryIdentity()))).rejects.toThrow(/用户/)
    await expect(ledgerQueryClient.fetchQuery(liabilityQueries.lendingSummary(currentQueryIdentity()))).rejects.toThrow(/用户/)
    expect(reminderApi.getDebtSummary).toHaveBeenCalledTimes(2)
    expect(lendingApi.getSummary).not.toHaveBeenCalled()
  })
})
