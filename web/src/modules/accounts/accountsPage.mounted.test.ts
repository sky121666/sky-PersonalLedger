// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { defineComponent, h, reactive } from 'vue'
import ui from '@nuxt/ui/vue-plugin'
import DesignSystemProvider from '@/design-system/DesignSystemProvider.vue'
import { accountApi, type Account, type AccountListResponse } from './api'
import { accountLogApi } from './logApi'
import { accountCommands } from './commands'
import { debtApi } from '@/modules/liabilities'
import { ledgerQueryClient } from '@/platform/query'
import { mockAdjustmentDatabase } from './__tests__/adjustmentDatabase'
import { bindSessionPort } from '@/platform/session/port'
import * as transport from '@/platform/http/generatedRequest'
import { authApi } from '@/platform/session/api'
import { deferred } from '@/test/componentScript'
import AccountsView from './pages/AccountsPage.vue'

const disposals: (() => void)[] = []
const bank = { id: 'bank', name: '日常卡', type: 'bank_card', icon: 'wallet', color: '#007aff',
  initial_balance: 100, current_balance: 99999, total_paid: 0, is_archived: false, sort_order: 2 } as Account
const archived = { ...bank, id: 'archived', name: '历史卡', is_archived: true, sort_order: 0 }
const result: AccountListResponse = { list: [bank, archived], total_assets: 150, total_liabilities: 25, net_assets: 125 }
const session = reactive({ userId: 7 as number | null, sessionGeneration: 3 })

beforeEach(() => {
  session.userId = 7
  bindSessionPort({ accessToken: 'fixture', get userId() { return session.userId }, get sessionGeneration() { return session.sessionGeneration },
    refresh: async () => true, clearSession() {}, onExpired() {} })
  vi.spyOn(accountApi, 'getList').mockResolvedValue(result)
  vi.spyOn(accountApi, 'updateSort').mockResolvedValue()
  vi.spyOn(accountLogApi, 'getByAccountId').mockResolvedValue({ list: [], total: 0, page: 1, page_size: 20 })
  vi.spyOn(debtApi, 'capabilities').mockResolvedValue({} as never)
  vi.spyOn(authApi, 'getProfile').mockResolvedValue({ id: 7 } as never)
  sessionStorage.clear()
})
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  ledgerQueryClient.clear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

async function page(path = '/accounts') {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/accounts', component: AccountsView }, { path: '/reminders', component: { template: '<div />' } },
    { path: '/account-logs', component: { template: '<div />' } },
  ] })
  await router.push(path)
  const wrapper = mount(defineComponent({
    setup: () => () => h(DesignSystemProvider, null, { default: () => h(AccountsView) }),
  }), {
    attachTo: document.body,
    global: { plugins: [router, ui, [VueQueryPlugin, { queryClient: ledgerQueryClient }]], stubs: { NetWorthPanel: true } },
  })
  disposals.push(() => wrapper.unmount())
  await flushPromises()
  return { wrapper, router }
}

describe('mounted account module through its legacy route bridge', () => {
  it('keeps a credit excess visible and suppresses misleading comparisons when totals disagree', async () => {
    const card = { ...bank, type: 'credit' as const, credit_limit: 100, current_balance: 105.01 }
    vi.mocked(accountApi.getList).mockResolvedValue({ list: [card], total_assets: 0, total_liabilities: 105.01, net_assets: -100 })
    const { wrapper } = await page()
    expect(wrapper.text()).toContain('欠款超出信用额度 ¥5.01')
    expect(wrapper.text()).toContain('净值 ¥-100.00 不一致')
    expect(wrapper.find('.overview-track').exists()).toBe(false)
    expect(wrapper.get('[aria-label="管理负债 日常卡"]').attributes('href')).toContain('account_id=bank')
  })
  it('does not treat a credit surplus as excess debt', async () => {
    const card = { ...bank, type: 'credit' as const, credit_limit: 100, current_balance: -105 }
    vi.mocked(accountApi.getList).mockResolvedValue({ ...result, list: [card] })
    const { wrapper } = await page()
    expect(wrapper.text()).toContain('溢缴款')
    expect(wrapper.text()).not.toContain('欠款超出信用额度')
  })
  it('shows identity loading instead of an empty wallet before the owner is confirmed', async () => {
    session.userId = null
    const { wrapper } = await page()
    expect(wrapper.get('[role="status"]').text()).toContain('正在确认当前用户')
    expect(wrapper.find('.wallet-empty').exists()).toBe(false)
    expect(accountApi.getList).not.toHaveBeenCalled()
    session.userId = 7
    await flushPromises()
    expect(accountApi.getList).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
  })
  it('uses server totals and reads only the selected active account logs', async () => {
    const { wrapper } = await page()
    const overview = wrapper.get('[aria-label="全部账户资产总览"]')
    expect(overview.text()).toContain('125.00')
    expect(overview.text()).toContain('150.00')
    expect(overview.text()).toContain('25.00')
    expect(accountApi.getList).toHaveBeenCalledExactlyOnceWith(true,
      expect.objectContaining({ _sessionGeneration: 3, signal: expect.any(AbortSignal) }))
    expect(accountLogApi.getByAccountId).toHaveBeenCalledExactlyOnceWith('bank', { page: 1, page_size: 20 },
      expect.objectContaining({ _sessionGeneration: 3, signal: expect.any(AbortSignal) }))
  })

  it('opens a linked archived account without replacing its route with an active account', async () => {
    const { wrapper, router } = await page('/accounts?account_id=archived')
    expect(wrapper.get('.wallet-side').text()).toContain('历史卡')
    expect(router.currentRoute.value.query.account_id).toBe('archived')
    expect(accountLogApi.getByAccountId).toHaveBeenCalledExactlyOnceWith('archived', expect.anything(), expect.anything())
  })

  it('exposes the archive filter state while switching the visible account and its route', async () => {
    const { wrapper, router } = await page()
    const toggle = wrapper.get('[aria-label="显示归档账户"]')
    expect(toggle.attributes('aria-pressed')).toBe('false')
    await toggle.trigger('click')
    await flushPromises()
    expect(wrapper.get('[aria-label="显示归档账户"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('.wallet-side').text()).toContain('历史卡')
    expect(router.currentRoute.value.query.account_id).toBe('archived')
    await toggle.trigger('click')
    await flushPromises()
    expect(toggle.attributes('aria-pressed')).toBe('false')
    expect(wrapper.get('.wallet-side').text()).toContain('日常卡')
    expect(router.currentRoute.value.query.account_id).toBe('bank')
  })

  it('preserves successful balances on refresh failure and recovers on the real retry button', async () => {
    const { wrapper } = await page()
    vi.mocked(accountApi.getList).mockRejectedValueOnce(Error('fixture offline'))
    await accountCommands.updateSort(['archived', 'bank'])
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('上次成功加载')
    expect(wrapper.get('[aria-label="全部账户资产总览"]').text()).toContain('125.00')
    const retryResult = deferred<AccountListResponse>()
    vi.mocked(accountApi.getList).mockReturnValueOnce(retryResult.promise)
    const retry = wrapper.get('[role="alert"] button')
    await retry.trigger('click')
    await flushPromises()
    expect(retry.attributes('disabled')).toBeDefined()
    expect(retry.attributes('aria-busy')).toBe('true')
    expect(wrapper.get('[aria-label="全部账户资产总览"]').text()).toContain('125.00')
    retryResult.resolve(result)
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it.each([false, true])('announces a pending ledger retry with cached records %s and keeps refresh unavailable', async cached => {
    if (!cached) vi.mocked(accountLogApi.getByAccountId).mockRejectedValueOnce(Error('fixture offline'))
    const { wrapper } = await page()
    const ledger = wrapper.get('[aria-label="账户余额流水"]')
    if (cached) {
      vi.mocked(accountLogApi.getByAccountId).mockRejectedValueOnce(Error('fixture offline'))
      await ledger.get('[aria-label="刷新流水"]').trigger('click')
      await flushPromises()
    }
    expect(ledger.get('[role="alert"]').text()).toContain('流水暂时无法加载')
    const retryResult = deferred<Awaited<ReturnType<typeof accountLogApi.getByAccountId>>>()
    vi.mocked(accountLogApi.getByAccountId).mockReturnValueOnce(retryResult.promise)
    const retry = ledger.get('[role="alert"] button')
    await retry.trigger('click')
    await flushPromises()
    expect(ledger.attributes('aria-busy')).toBe('true')
    if (cached) {
      expect(ledger.get('[aria-label="重新加载流水"]').attributes('aria-busy')).toBe('true')
      expect(ledger.get('[aria-label="重新加载流水"]').attributes('disabled')).toBeDefined()
    } else {
      expect(ledger.get('[role="status"]').text()).toContain('正在加载流水')
      expect(ledger.find('[aria-label="重新加载流水"]').exists()).toBe(false)
    }
    expect(ledger.get('[aria-label="刷新流水"]').attributes('aria-busy')).toBe('true')
    expect(ledger.get('[aria-label="刷新流水"]').attributes('disabled')).toBeDefined()
    retryResult.resolve({ list: [], total: 0, page: 1, page_size: 20 })
    await flushPromises()
    expect(ledger.attributes('aria-busy')).toBe('false')
    expect(ledger.find('[role="alert"]').exists()).toBe(false)
    expect(ledger.text()).toContain('暂无余额流水')
    expect(ledger.get('[aria-label="刷新流水"]').attributes('disabled')).toBeUndefined()
  })

  it('invalidates account queries once after archiving and keeps the requested sort order', async () => {
    vi.spyOn(accountApi, 'archive').mockResolvedValue()
    vi.spyOn(accountApi, 'updateSort').mockResolvedValue()
    await page()
    await accountCommands.archive('bank', true)
    await flushPromises()
    expect(accountApi.archive).toHaveBeenCalledExactlyOnceWith('bank', true)
    expect(accountApi.getList).toHaveBeenCalledTimes(2)
    expect(accountLogApi.getByAccountId).toHaveBeenCalledTimes(2)
    await accountCommands.updateSort(['archived', 'bank'])
    await flushPromises()
    expect(accountApi.updateSort).toHaveBeenCalledExactlyOnceWith(['archived', 'bank'])
    expect(accountApi.getList).toHaveBeenCalledTimes(3)
  })

  it('leaves caches and the original error intact after a rejected account command', async () => {
    const cause = Error('referenced history')
    vi.spyOn(accountApi, 'delete').mockRejectedValue(cause)
    await page()
    await expect(accountCommands.delete('bank')).rejects.toBe(cause)
    await flushPromises()
    expect(accountApi.getList).toHaveBeenCalledTimes(1)
  })

  it('uses the mounted Nuxt Form schema to block invalid native submissions and focus the invalid name', async () => {
    const create = vi.spyOn(accountApi, 'create')
    const { wrapper } = await page()
    await wrapper.get('[aria-label="添加新账户"]').trigger('click')
    await flushPromises()
    const editor = new DOMWrapper(document.querySelector<HTMLFormElement>('#account-form')!)
    const name = editor.get<HTMLInputElement>('input[name="name"]')
    await name.setValue('   ')
    await editor.trigger('submit')
    await flushPromises()
    expect(editor.get('[role="alert"]').text()).toContain('请输入卡片名称')
    expect(name.attributes('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(name.element)
    expect(create).not.toHaveBeenCalled()
  })

  it('keeps the original creation key and hidden legacy payload when the real Form confirms a pending request', async () => {
    const payload = { name: ' 原始待确认卡片 ', type: 'credit' as const, initial_balance: 123.45,
      icon: 'credit-card', color: '#007aff', payment_day: 8, billing_day: null, remark: '保留历史字段',
      idempotency_key: '11111111-1111-4111-8111-111111111111' }
    sessionStorage.setItem('personal-ledger:account-creation-write:v1:7', JSON.stringify({
      version: 1, owner: 7, key: payload.idempotency_key, attempt: 1, payload,
    }))
    vi.spyOn(accountApi, 'create').mockResolvedValue({ ...bank, id: 'confirmed' })
    const { wrapper } = await page()
    await wrapper.get('[aria-label="添加新账户"]').trigger('click')
    await flushPromises()
    const editor = new DOMWrapper(document.querySelector<HTMLFormElement>('#account-form')!)
    expect(editor.get<HTMLInputElement>('input[name="name"]').element.value).toBe(' 原始待确认卡片 ')
    expect(editor.get('fieldset').attributes('disabled')).toBeDefined()
    await editor.trigger('submit')
    await flushPromises()
    expect(accountApi.create).toHaveBeenCalledExactlyOnceWith(payload)
    expect(sessionStorage.getItem('personal-ledger:account-creation-write:v1:7')).toBeNull()
    expect(document.querySelector('#account-form')).toBeNull()
  })

  it('reconciles from the account menu and refreshes both balance and logs', async () => {
    const { wrapper } = await page()
    mockAdjustmentDatabase()
    const send = vi.spyOn(transport, 'generatedRequest').mockResolvedValue({ code: 0, data: {
      account_id: 'bank', balance_before: 99999, balance_after: 99999.01, difference: 0.01, log_id: 'log-1',
    } })
    await wrapper.get('[aria-label="账户操作 日常卡"]').trigger('click')
    const adjust = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      .find(button => button.textContent?.trim() === '余额校准')!
    adjust.click()
    await flushPromises()
    const form = new DOMWrapper(document.querySelector<HTMLFormElement>('#adjustment-form')!)
    await form.get('#adjustment-actual').setValue('99999.01')
    await form.get('input[maxlength]').setValue('核对银行余额')
    expect(form.text()).toContain('+0.01 元')
    await form.trigger('submit')
    expect(send).not.toHaveBeenCalled()
    await form.trigger('submit')
    await flushPromises()
    expect(send).toHaveBeenCalledTimes(1)
    expect(accountApi.getList).toHaveBeenCalledTimes(2)
    expect(accountLogApi.getByAccountId).toHaveBeenCalledTimes(2)
    expect(document.querySelector('#adjustment-form')).toBeNull()
  })

  it('submits only editable account metadata through the real Form', async () => {
    vi.spyOn(accountApi, 'update').mockResolvedValue(bank)
    const { wrapper } = await page()
    await wrapper.get('[aria-label="账户操作 日常卡"]').trigger('click')
    const edit = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      .find(button => button.textContent?.trim() === '编辑')!
    edit.click()
    await flushPromises()
    const editor = new DOMWrapper(document.querySelector<HTMLFormElement>('#account-form')!)
    expect(editor.find('input[name="initial_balance"]').exists()).toBe(false)
    expect(editor.find('select[name="type"]').exists()).toBe(false)
    await editor.get('input[name="name"]').setValue(' 编辑后的卡片 ')
    await editor.trigger('submit')
    await flushPromises()
    expect(accountApi.update).toHaveBeenCalledExactlyOnceWith('bank', {
      name: ' 编辑后的卡片 ', icon: 'wallet', color: '#007aff',
    })
    expect(document.querySelector('#account-form')).toBeNull()
  })

  it('does not cancel a pending navigation away from /accounts when the account list resolves late', async () => {
    const listDeferred = deferred<AccountListResponse>()
    const budgetsChunk = deferred<{ template: string }>()
    vi.mocked(accountApi.getList).mockReturnValueOnce(listDeferred.promise)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/accounts', component: AccountsView },
        { path: '/budgets', component: () => budgetsChunk.promise },
        { path: '/reminders', component: { template: '<div />' } },
        { path: '/account-logs', component: { template: '<div />' } },
      ],
    })
    await router.push('/accounts')
    const wrapper = mount(defineComponent({
      setup: () => () => h(DesignSystemProvider, null, { default: () => h(AccountsView) }),
    }), {
      attachTo: document.body,
      global: { plugins: [router, ui, [VueQueryPlugin, { queryClient: ledgerQueryClient }]], stubs: { NetWorthPanel: true } },
    })
    disposals.push(() => wrapper.unmount())
    await flushPromises()
    const leaving = router.push('/budgets')
    await flushPromises()
    listDeferred.resolve(result)
    await flushPromises()
    budgetsChunk.resolve({ template: '<div>budgets</div>' })
    await leaving
    expect(router.currentRoute.value.path).toBe('/budgets')
    expect(router.currentRoute.value.query).toEqual({})
  })
})
