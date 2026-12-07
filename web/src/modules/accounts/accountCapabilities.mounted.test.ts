// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, reactive } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import ui from '@nuxt/ui/vue-plugin'
import DesignSystemProvider from '@/design-system/DesignSystemProvider.vue'
import { debtApi, liabilityQueries, type DebtCapabilities } from '@/modules/liabilities'
import { currentQueryIdentity, ledgerQueryClient, publishLedgerChange } from '@/platform/query'
import { authApi } from '@/platform/session/api'
import { bindSessionPort } from '@/platform/session/port'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import { deferred } from '@/test/componentScript'
import { accountApi, type Account } from './api'
import { accountLogApi } from './logApi'
import AccountsPage from './pages/AccountsPage.vue'

const disposals: (() => void)[] = []
const session = reactive({ userId: 7 as number | null, sessionGeneration: 3 })
const bank = { id: 'bank', name: '日常卡', type: 'bank_card', icon: 'wallet', color: '#007aff',
  initial_balance: 100, current_balance: 100, total_paid: 0, is_archived: false, sort_order: 0 } as Account
const supported: DebtCapabilities = { contract_version: 1, multiple_plans: true, explicit_allocation: true,
  reversal: true, managed_accounts: 'new_accounts_only', external_cash_interest: false }

beforeEach(() => {
  session.userId = 7
  session.sessionGeneration = 3
  sessionStorage.clear()
  bindSessionPort({ accessToken: 'fixture', get userId() { return session.userId },
    get sessionGeneration() { return session.sessionGeneration },
    refresh: async () => true, clearSession() {}, onExpired() {} })
  vi.spyOn(accountApi, 'getList').mockResolvedValue({
    list: [bank], total_assets: 100, total_liabilities: 0, net_assets: 100,
  })
  vi.spyOn(accountLogApi, 'getByAccountId').mockResolvedValue({ list: [], total: 0, page: 1, page_size: 20 })
  vi.spyOn(authApi, 'getProfile').mockResolvedValue({ id: 7 } as never)
  vi.spyOn(debtApi, 'capabilities').mockResolvedValue(supported)
  vi.spyOn(debtApi, 'plans').mockResolvedValue([])
  vi.spyOn(debtApi, 'operations').mockResolvedValue([])
})

afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  ledgerQueryClient.clear()
  sessionStorage.clear()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

async function page(copies = 1) {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/accounts', component: { render: () => null } },
    { path: '/reminders', component: { render: () => null } },
    { path: '/account-logs', component: { render: () => null } },
  ] })
  await router.push('/accounts')
  const wrapper = mount(defineComponent({
    setup: () => () => h(DesignSystemProvider, null, {
      default: () => Array.from({ length: copies }, () => h(AccountsPage)),
    }),
  }), {
    attachTo: document.body,
    global: { plugins: [router, ui, [VueQueryPlugin, { queryClient: ledgerQueryClient }]],
      stubs: { NetWorthPanel: true } },
  })
  disposals.push(() => wrapper.unmount())
  await flushPromises()
  return wrapper
}

async function openCreditForm(wrapper: Awaited<ReturnType<typeof page>>) {
  await wrapper.get('[aria-label="添加新账户"]').trigger('click')
  await flushPromises()
  const editor = new DOMWrapper(document.querySelector<HTMLFormElement>('#account-form')!)
  await editor.get('[aria-label="账户类型"]').setValue('credit')
  await flushPromises()
  return editor
}

describe('账户页实际分期能力订阅', () => {
  it.each([404, 409])('续期 HTTP %s 显示能力错误，原重试入口恢复多分期选项', async status => {
    vi.mocked(debtApi.capabilities).mockRejectedValueOnce(new SessionUnavailableError(status))
    const wrapper = await page()
    expect(wrapper.text()).toContain('多分期能力暂未确认')
    const retry = wrapper.findAll('button').find(button => button.text() === '重试')!
    expect(retry).toBeDefined()
    expect(retry.isVisible()).toBe(true)
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('多分期能力暂未确认')
    expect(debtApi.capabilities).toHaveBeenCalledTimes(2)
    const editor = await openCreditForm(wrapper)
    expect(editor.get('[aria-label="负债管理方式"]').text()).toContain('多分期')
    expect(debtApi.capabilities).toHaveBeenCalledWith(expect.objectContaining({
      signal: expect.any(AbortSignal), _sessionGeneration: 3,
    }))
  })

  it('原能力接口 HTTP 404 仍兼容降级，保留旧模式账户编辑', async () => {
    vi.mocked(debtApi.capabilities).mockRejectedValue({ status: 404 })
    const wrapper = await page()
    expect(wrapper.text()).not.toContain('多分期能力暂未确认')
    const editor = await openCreditForm(wrapper)
    expect(editor.find('[aria-label="负债管理方式"]').exists()).toBe(false)
    expect(editor.get<HTMLInputElement>('input[name="name"]').element.disabled).toBe(false)
    expect(editor.get('[aria-label="账户类型"]').element).toBeDefined()
  })

  it('同身份挂载共享一次能力读取，账本失效实际刷新两个订阅', async () => {
    const wrapper = await page(2)
    expect(debtApi.capabilities).toHaveBeenCalledTimes(1)
    const capabilityReads = ledgerQueryClient.getQueryCache().getAll()
      .filter(query => (query.state.data as DebtCapabilities | undefined)?.managed_accounts === 'new_accounts_only')
    expect(capabilityReads).toHaveLength(1)
    expect(capabilityReads[0]!.getObserversCount()).toBe(2)
    vi.mocked(debtApi.capabilities).mockRejectedValueOnce(new SessionUnavailableError(404))
    await publishLedgerChange({ kind: 'debt' })
    await flushPromises()
    expect(debtApi.capabilities).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('[role="status"]').filter(status => status.text().includes('多分期能力暂未确认'))).toHaveLength(2)
  })

  it('账户只读取所需数据，分期工作区复用同一份能力缓存', async () => {
    await page()
    expect(accountApi.getList).toHaveBeenCalledTimes(1)
    expect(debtApi.plans).not.toHaveBeenCalled()
    expect(debtApi.operations).not.toHaveBeenCalled()
    const workspace = await ledgerQueryClient.fetchQuery(liabilityQueries.workspace(currentQueryIdentity()))
    expect(workspace.capabilities).toEqual(supported)
    expect(debtApi.capabilities).toHaveBeenCalledTimes(1)
    expect(debtApi.plans).toHaveBeenCalledTimes(1)
  })

  it('刷新失败时关闭旧能力授权，保留错误与重试入口', async () => {
    const wrapper = await page()
    let editor = await openCreditForm(wrapper)
    expect(editor.find('[aria-label="负债管理方式"]').exists()).toBe(true)
    vi.mocked(debtApi.capabilities).mockRejectedValueOnce(new SessionUnavailableError(409))
    await publishLedgerChange({ kind: 'debt' })
    await flushPromises()
    expect(wrapper.text()).toContain('多分期能力暂未确认')
    editor = new DOMWrapper(document.querySelector<HTMLFormElement>('#account-form')!)
    expect(editor.find('[aria-label="负债管理方式"]').exists()).toBe(false)
  })

  it('身份切换取消旧能力读取，迟到成功不能开放新身份的多分期', async () => {
    const previous = deferred<DebtCapabilities>()
    vi.mocked(debtApi.capabilities).mockReturnValueOnce(previous.promise)
      .mockResolvedValue({ ...supported, multiple_plans: false })
    const wrapper = await page()
    const previousSignal = vi.mocked(debtApi.capabilities).mock.calls[0]?.[0]?.signal
    session.userId = 8
    session.sessionGeneration = 4
    await flushPromises()
    expect(previousSignal?.aborted).toBe(true)
    expect(debtApi.capabilities).toHaveBeenLastCalledWith(expect.objectContaining({ _sessionGeneration: 4 }))
    previous.resolve(supported)
    await flushPromises()
    const editor = await openCreditForm(wrapper)
    expect(editor.find('[aria-label="负债管理方式"]').exists()).toBe(false)
  })

  it('用户未确认时不读取能力，确认后订阅携带该会话身份', async () => {
    session.userId = null
    await page()
    expect(debtApi.capabilities).not.toHaveBeenCalled()
    session.userId = 7
    await flushPromises()
    expect(debtApi.capabilities).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      signal: expect.any(AbortSignal), _sessionGeneration: 3,
    }))
  })
})
