// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createPinia } from 'pinia'
import { VueQueryPlugin } from '@tanstack/vue-query'
import ui from '@nuxt/ui/vue-plugin'
import DesignSystemProvider from '@/design-system/DesignSystemProvider.vue'
import { bindSessionPort } from '@/platform/session/port'
import { currentQueryIdentity, invalidateLedgerChange, ledgerQueryClient } from '@/platform/query'
import { accountApi } from '@/modules/accounts'
import { authApi } from '@/modules/identity'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import { fileApi, transactionApi } from '@/modules/transactions'
import DebtManagementView from './pages/DebtManagementPage.vue'
import DebtView from './pages/DebtPage.vue'
import ReminderView from './pages/ReminderPage.vue'
import LendingView from './pages/LendingPage.vue'
import { createDebtJournal, debtApi, lendingApi, reminderApi } from './index'

const wrappers: VueWrapper[] = []
const caps = { contract_version: 1, multiple_plans: true, explicit_allocation: true, reversal: true,
  managed_accounts: 'new_accounts_only', external_cash_interest: false, operation_history: true }
const reminderSummary = { total_debt: 100, total_paid: 0, total_principal: 100, progress: 0, active_loans: 1,
  paid_off_loans: 0, next_payment_day: 1, next_payment_name: '提醒', days_until_next: 1 }
const lendingSummary = { total_lend_out: 100, total_borrow_in: 0, active_lend_out: 1, active_borrow_in: 0,
  settled_lend_out: 0, settled_borrow_in: 0, total_receivable: 100, total_payable: 0, net_lending: 100 }
const lending = { id: 'loan', user_id: 7, type: 'lend_out' as const, contact_name: '模拟联系人', principal: 100,
  current_balance: 100, total_repaid: 0, lend_date: '2026-11-04T01:00:00.000Z', is_settled: false,
  created_at: '2026-11-04T01:00:00.000Z', updated_at: '2026-11-04T01:00:00.000Z' }
const receiptOperation = { id: 'receipt', kind: 'payment', account_id: null, standalone_plan_id: 'plan',
  source_account_id: null, source_kind: 'external', amount: 100, unapplied_amount: 100, unplanned_payment: 0,
  payment_id: null, reversal_of: null, reversed_by: null, occurred_at: '2026-11-01T00:00:00Z',
  created_at: '2026-11-01T00:00:00Z' }
const receipt = { operation: receiptOperation, allocations: [], account_effects: [], transactions: [],
  unallocated_amount: 100, active_allocations: [] }

beforeEach(() => {
  sessionStorage.clear()
  bindSessionPort({ accessToken: 'fixture', userId: 7, sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {} })
  vi.spyOn(authApi, 'getProfile').mockResolvedValue({ id: 7 } as never)
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 })
  vi.spyOn(debtApi, 'capabilities').mockResolvedValue(caps)
  vi.spyOn(debtApi, 'plans').mockResolvedValue([])
  vi.spyOn(debtApi, 'operations').mockResolvedValue([])
  vi.spyOn(debtApi, 'send').mockResolvedValue({} as never)
  vi.spyOn(reminderApi, 'getList').mockResolvedValue([])
  vi.spyOn(reminderApi, 'getDebtSummary').mockResolvedValue(reminderSummary)
  vi.spyOn(lendingApi, 'list').mockResolvedValue([lending])
  vi.spyOn(lendingApi, 'getSummary').mockResolvedValue(lendingSummary)
  vi.spyOn(lendingApi, 'recordRepayment').mockResolvedValue(lending)
})

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  ledgerQueryClient.clear()
  sessionStorage.clear()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function host(component: typeof DebtManagementView | typeof DebtView | typeof LendingView | typeof ReminderView, path = '/reminders') {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/reminders', component: { render: () => null } },
    { path: '/accounts', component: { render: () => null } },
  ] })
  await router.push(path)
  // Vue Router 5.7 persists an empty scroll map on initial navigation.
  expect(sessionStorage.getItem('vue-router:scroll')).toBe('{}')
  sessionStorage.removeItem('vue-router:scroll')
  const wrapper = mount(defineComponent({ setup: () => () => h(DesignSystemProvider, null, {
    default: () => h(component, component === ReminderView ? { active: true, embedded: true } : component === DebtView ? { active: true } : {}),
  }) }), {
    attachTo: document.body,
    global: { plugins: [createPinia(), router, ui, [VueQueryPlugin, { queryClient: ledgerQueryClient }]] },
  })
  wrappers.push(wrapper)
  await flushPromises()
  return { wrapper, router }
}

describe('负债工作区实际组件生命周期', () => {
  it('打开的凭证随领域失效更新金额和动作，保留弹窗及关闭按钮焦点', async () => {
    vi.mocked(debtApi.operations).mockResolvedValue([receiptOperation])
    vi.spyOn(debtApi, 'details').mockResolvedValueOnce(receipt).mockResolvedValue({
      ...receipt, operation: { ...receiptOperation, reversed_by: 'reversal' }, unallocated_amount: 0,
    })
    const { wrapper } = await host(DebtView)
    await wrapper.get('button[aria-label="查看凭证 登记付款 receipt"]').trigger('click')
    await flushPromises()
    await vi.waitFor(() => expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain('当前可分配 ¥100.00'))
    const dialog = document.body.querySelector('[role="dialog"]')!
    const close = [...dialog.querySelectorAll('button')].find(button => button.textContent?.trim() === '关闭')!
    expect([...dialog.querySelectorAll('button')].some(button => button.textContent?.trim() === '分配付款')).toBe(true)
    close.focus()
    await invalidateLedgerChange(ledgerQueryClient, currentQueryIdentity(), { kind: 'debt' })
    await flushPromises()
    expect(document.body.querySelector('[role="dialog"]')).toBe(dialog)
    expect(dialog.textContent).toContain('已撤销')
    expect(dialog.textContent).toContain('当前可分配 ¥0.00')
    expect([...dialog.querySelectorAll('button')].some(button => ['分配付款', '撤销此操作'].includes(button.textContent?.trim() ?? ''))).toBe(false)
    expect(document.activeElement).toBe(close)
    expect(debtApi.send).not.toHaveBeenCalled()
  })

  it('凭证刷新失败时隐藏旧分配与撤销入口，原位重试后才恢复操作', async () => {
    vi.mocked(debtApi.operations).mockResolvedValue([receiptOperation])
    vi.spyOn(debtApi, 'details').mockResolvedValueOnce(receipt)
      .mockRejectedValueOnce(Error('凭证暂不可用')).mockResolvedValue(receipt)
    const { wrapper } = await host(DebtView)
    await wrapper.get('button[aria-label="查看凭证 登记付款 receipt"]').trigger('click')
    await flushPromises()
    const dialog = document.body.querySelector('[role="dialog"]')!
    expect(dialog.textContent).toContain('当前可分配 ¥100.00')
    await invalidateLedgerChange(ledgerQueryClient, currentQueryIdentity(), { kind: 'debt' })
    await flushPromises()
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe('凭证暂不可用')
    expect([...dialog.querySelectorAll('button')].some(button => ['分配付款', '撤销此操作'].includes(button.textContent?.trim() ?? ''))).toBe(false)
    const retry = [...dialog.querySelectorAll('button')].find(button => button.textContent?.trim() === '重新加载凭证')!
    retry.click()
    await flushPromises()
    expect(dialog.querySelector('[role="alert"]')).toBeNull()
    expect(dialog.textContent).toContain('当前可分配 ¥100.00')
    expect([...dialog.querySelectorAll('button')].find(button => button.textContent?.trim() === '分配付款')?.disabled).toBe(false)
    expect(debtApi.send).not.toHaveBeenCalled()
  })

  it('提醒付款校验在当前弹窗内持续展示，修正输入后清除且无效输入不发送', async () => {
    vi.mocked(reminderApi.getList).mockResolvedValue([{
      id: 'reminder', name: '合成提醒', loan_type: 'other', payment_day: 15,
      advance_days: 3, principal: 5000, current_balance: 5000, amount: 1020,
      total_paid: 0, interest_paid: 0, is_enabled: true,
    }] as never)
    vi.mocked(accountApi.getList).mockResolvedValue({
      list: [{ id: 'bank', name: '合成账户', type: 'bank_card', current_balance: 8800 }],
      total_assets: 8800, total_liabilities: 0, net_assets: 8800,
    } as never)
    const send = vi.spyOn(reminderApi, 'recordPayment').mockResolvedValue({} as never)
    const { wrapper } = await host(ReminderView)
    await wrapper.findAll('button').find(button => button.text() === '+ 记录还款')!.trigger('click')
    await flushPromises()
    await vi.waitFor(() => expect(document.body.querySelector('[role="dialog"]')).not.toBeNull())
    const dialog = document.body.querySelector('[role="dialog"]')!
    const confirm = [...dialog.querySelectorAll('button')].find(button => button.textContent?.trim() === '确认还款')!
    const setField = async (label: string, value: string, event = 'input') => {
      const field = dialog.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`)!
      field.value = value
      field.dispatchEvent(new Event(event, { bubbles: true }))
      await flushPromises()
    }
    confirm.click()
    await flushPromises()
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe('请选择还款账户')
    await setField('还款账户', 'bank', 'change')
    expect(dialog.querySelector('[role="alert"]')).toBeNull()
    await setField('本金', '1000')
    await setField('利息', '20')
    confirm.click()
    await flushPromises()
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe('请选择本金是否计入消费，不会根据关联账户推断')
    await setField('本次本金消费口径', 'repayment', 'change')
    expect(dialog.querySelector('[role="alert"]')).toBeNull()
    await setField('本次利息消费口径', 'already_recorded', 'change')
    confirm.click()
    await flushPromises()
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe('请确认这笔利息已计入支出')
    expect(send).not.toHaveBeenCalled()
    expect(sessionStorage.length).toBe(0)
  })

  it('DebtManagement 切换 v-show 保留两个实例和原待确认 key/payload/attempt', async () => {
    const journal = createDebtJournal(7)
    const pending = journal.attempt(journal.stage({ kind: 'interest', target: 'plan', payload: { amount: 2 } }))
    const original = sessionStorage.getItem('personal-ledger:debt-write:v1:7')
    const { wrapper, router } = await host(DebtManagementView)
    const debt = wrapper.getComponent(DebtView)
    const reminder = wrapper.getComponent(ReminderView)
    const debtElement = debt.element
    const reminderElement = reminder.element
    expect(debt.isVisible()).toBe(true)
    expect(reminder.isVisible()).toBe(false)
    expect(debt.text()).toContain('上次操作结果尚未确认')
    await router.replace({ path: '/reminders', query: { view: 'reminders' } })
    await flushPromises()
    expect(wrapper.getComponent(DebtView).element).toBe(debtElement)
    expect(wrapper.getComponent(ReminderView).element).toBe(reminderElement)
    expect(debt.isVisible()).toBe(false)
    expect(reminder.isVisible()).toBe(true)
    await router.replace('/reminders')
    await flushPromises()
    expect(debt.isVisible()).toBe(true)
    expect(debt.text()).toContain('确认上次操作结果')
    expect(journal.read()).toEqual(pending)
    expect(sessionStorage.getItem('personal-ledger:debt-write:v1:7')).toBe(original)
    expect(reminderApi.getList).toHaveBeenCalledTimes(1)
    expect(debtApi.plans).toHaveBeenCalledTimes(1)
    expect(debtApi.send).not.toHaveBeenCalled()
  })

  it('旧无 owner 借贷还款可查看原输入，但确认不会发送或改写历史记录', async () => {
    const storageKey = 'personal-ledger:pending-repayment:v1:lending:loan'
    const original = JSON.stringify({ version: 1, kind: 'lending', targetId: 'loan',
      key: '11111111-1111-4111-8111-111111111111', payload: { amount: 20, record_date: '2026-10-15T08:30', create_transaction: false }, attempt: 3 })
    sessionStorage.setItem(storageKey, original)
    const { wrapper } = await host(LendingView)
    const trigger = wrapper.findAll('button').find(button => button.text() === '确认上次还款结果')!
    await trigger.trigger('click')
    await flushPromises()
    const dialog = document.body.querySelector('[role="dialog"]')!
    expect(dialog).not.toBeNull()
    const amount = dialog.querySelector<HTMLInputElement>('input[type="number"]')!
    expect(amount.value).toBe('20')
    const confirm = [...dialog.querySelectorAll('button')].find(button => button.textContent?.trim() === '确认上次还款结果')!
    expect(confirm).toBeDefined()
    confirm.click()
    await flushPromises()
    expect(document.body.textContent).toMatch(/所属账本|身份/)
    expect(lendingApi.recordRepayment).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(storageKey)).toBe(original)
  })

  it.each([404, 409])('借贷首次还款遇到续期 HTTP %s 锁定原输入并以原 key/payload 重试', async status => {
    const send = vi.mocked(lendingApi.recordRepayment).mockRejectedValueOnce(new SessionUnavailableError(status))
    const { wrapper } = await host(LendingView)
    await wrapper.findAll('button').find(button => button.text() === '还款')!.trigger('click')
    await flushPromises()
    const dialog = document.body.querySelector('[role="dialog"]')!
    const amount = dialog.querySelector<HTMLInputElement>('[aria-label="还款金额"]')!
    const recordDate = dialog.querySelector<HTMLInputElement>('[aria-label="还款日期"]')!
    amount.value = '20'
    amount.dispatchEvent(new Event('input', { bubbles: true }))
    recordDate.value = '2026-10-15T08:30'
    recordDate.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    const confirm = [...dialog.querySelectorAll('button')].find(button => button.textContent?.trim() === '确认还款')!
    confirm.click()
    await flushPromises()
    expect(send).toHaveBeenCalledTimes(1)
    const storageKey = 'personal-ledger:pending-repayment:v1:lending:loan'
    const raw = sessionStorage.getItem(storageKey)
    expect(raw).not.toBeNull()
    const original = JSON.parse(raw!)
    expect(original).toMatchObject({ key: send.mock.calls[0]![1].idempotency_key, attempt: 1,
      payload: { amount: 20, record_date: new Date('2026-10-15T08:30').toISOString(), create_transaction: false } })
    expect(amount.disabled).toBe(true)
    expect(recordDate.disabled).toBe(true)
    expect(dialog.textContent).toContain('上次还款结果尚未确认')
    const retry = [...dialog.querySelectorAll('button')].find(button => button.textContent?.trim() === '确认上次还款结果')!
    retry.click()
    await flushPromises()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0])
    expect(sessionStorage.getItem(storageKey)).toBeNull()
  })

  it.each(['reminder', 'lending'] as const)('%s 读取失败显示重试，并通过原 Query 重新订阅成功数据', async kind => {
    const read = kind === 'reminder' ? vi.mocked(reminderApi.getList) : vi.mocked(lendingApi.list)
    read.mockRejectedValueOnce(Error('读取暂时失败'))
    const { wrapper } = await host(kind === 'reminder' ? ReminderView : LendingView)
    expect(wrapper.get('[role="alert"]').text()).toContain('读取暂时失败')
    const retry = wrapper.findAll('button').find(button => button.text() === '重新加载')!
    await retry.trigger('click')
    await flushPromises()
    expect(read).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    if (kind === 'lending') expect(wrapper.text()).toContain('模拟联系人')
  })
})

const cardFixtures = [
  { id: 'card-a', name: '甲账户', type: 'credit', current_balance: 1200, credit_limit: 50000, payment_day: 15, billing_day: 3, color: '#3B82F6' },
  { id: 'card-b', name: '乙账户', type: 'credit', current_balance: 0, credit_limit: 20000, payment_day: 20, billing_day: 5, color: '#10B981' },
]
const reminderFixture = {
  id: 'reminder-a', name: '甲提醒', account_id: 'card-a', loan_type: 'credit_card', payment_day: 15,
  advance_days: 3, principal: 50000, current_balance: 1000, amount: 100, total_paid: 0, interest_paid: 0,
  color: '#3B82F6', remark: '', evidence: '', is_enabled: true,
}

async function openReminderEditor() {
  vi.mocked(accountApi.getList).mockResolvedValue({ list: cardFixtures } as never)
  const { wrapper } = await host(ReminderView)
  await wrapper.findAll('button').find(button => button.text() === '添加提醒')!.trigger('click')
  await flushPromises()
  return document.body.querySelector<HTMLElement>('[role="dialog"]')!
}

async function setDialogField(dialog: Element, selector: string, value: string, event = 'input') {
  const field = dialog.querySelector<HTMLInputElement | HTMLSelectElement>(selector)!
  expect(field, selector).not.toBeNull()
  field.value = value
  field.dispatchEvent(new Event(event, { bubbles: true }))
  await flushPromises()
  return field
}

describe('审查回归 F01 F13 F15 F16 F17 F18 F31', () => {
  it('F31 编辑其他字段时保留服务端支持的 60 天提前提醒', async () => {
    vi.mocked(reminderApi.getList).mockResolvedValue([{ ...reminderFixture, advance_days: 60 }] as never)
    const send = vi.spyOn(reminderApi, 'update').mockResolvedValue(reminderFixture as never)
    const { wrapper } = await host(ReminderView)
    await wrapper.get('[aria-label="编辑提醒 甲提醒"]').trigger('click')
    await flushPromises()
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!
    await setDialogField(dialog, '[name="remark"]', '只改备注')
    dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(send).toHaveBeenCalledExactlyOnceWith('reminder-a', expect.objectContaining({
      advance_days: 60, remark: '只改备注',
    }))
  })

  it('F31 新还款取消关联后关闭余额同步并只发送未关联的原草稿', async () => {
    vi.mocked(accountApi.getList).mockResolvedValue({
      list: [{ id: 'cash', name: '到账账户', type: 'cash', current_balance: 1000 }],
    } as never)
    const { wrapper } = await host(LendingView)
    await wrapper.findAll('button').find(button => button.text() === '还款')!.trigger('click')
    await flushPromises()
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!
    await setDialogField(dialog, '[name="amount"]', '25')
    await setDialogField(dialog, '[name="account_id"]', 'cash', 'change')
    expect(dialog.querySelector<HTMLInputElement>('[name="create_transaction"]')?.checked).toBe(true)
    const select = dialog.querySelector<HTMLSelectElement>('[name="account_id"]')!
    await setDialogField(dialog, '[name="account_id"]', select.options[0]!.value, 'change')
    expect(dialog.querySelector('[name="create_transaction"]')).toBeNull()
    dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(lendingApi.recordRepayment).toHaveBeenCalledTimes(1)
    const payload = vi.mocked(lendingApi.recordRepayment).mock.calls[0]![1]
    expect(payload).toMatchObject({ amount: 25, create_transaction: false })
    expect(payload).not.toHaveProperty('account_id')
    expect(sessionStorage.length).toBe(0)
  })

  it('F01 自动关联跟随非零、零、重新选择及取消，未编辑的名称同步变化', async () => {
    const dialog = await openReminderEditor()
    await setDialogField(dialog, '[aria-label="提醒关联账户"]', 'card-a', 'change')
    expect(dialog.querySelector<HTMLInputElement>('[name="current_balance"]')!.value).toBe('1200')
    await setDialogField(dialog, '[aria-label="提醒关联账户"]', 'card-b', 'change')
    expect(dialog.querySelector<HTMLInputElement>('[name="current_balance"]')!.value).toBe('0')
    expect(dialog.querySelector<HTMLInputElement>('[name="name"]')!.value).toBe('乙账户')
    await setDialogField(dialog, '[aria-label="提醒关联账户"]', 'card-a', 'change')
    expect(dialog.querySelector<HTMLInputElement>('[name="current_balance"]')!.value).toBe('1200')
    await setDialogField(dialog, '[aria-label="提醒关联账户"]', '', 'change')
    expect(dialog.querySelector<HTMLInputElement>('[name="current_balance"]')!.value).toBe('')
    expect(dialog.querySelector<HTMLInputElement>('[name="name"]')!.value).toBe('')
    expect(dialog.querySelector<HTMLInputElement>('[name="payment_day"]')!.value).toBe('1')
  })

  it('F01 用户输入的名称、欠款与还款日不被账户切换或取消覆盖', async () => {
    const dialog = await openReminderEditor()
    await setDialogField(dialog, '[aria-label="提醒关联账户"]', 'card-a', 'change')
    await setDialogField(dialog, '[name="name"]', '用户名称')
    await setDialogField(dialog, '[name="current_balance"]', '88')
    await setDialogField(dialog, '[name="payment_day"]', '9')
    for (const accountId of ['card-b', '']) {
      await setDialogField(dialog, '[aria-label="提醒关联账户"]', accountId, 'change')
      expect(dialog.querySelector<HTMLInputElement>('[name="name"]')!.value).toBe('用户名称')
      expect(dialog.querySelector<HTMLInputElement>('[name="current_balance"]')!.value).toBe('88')
      expect(dialog.querySelector<HTMLInputElement>('[name="payment_day"]')!.value).toBe('9')
    }
  })

  it('F15 信用额度不填入本金，旧本金不能推导已偿还百分比', async () => {
    vi.mocked(reminderApi.getList).mockResolvedValue([reminderFixture] as never)
    vi.mocked(reminderApi.getDebtSummary).mockResolvedValue({ ...reminderSummary, progress: 98 } as never)
    const dialog = await openReminderEditor()
    await setDialogField(dialog, '[aria-label="提醒关联账户"]', 'card-a', 'change')
    expect(dialog.querySelector<HTMLInputElement>('[name="principal"]')!.value).toBe('')
    expect(document.body.textContent).not.toContain('98%')
    expect(document.body.textContent).not.toContain('98.0%')
    expect(document.body.textContent).toContain('累计记录还款')
  })

  it('F13 refetch 失败仍可看原工作区与待确认入口，不变更原 key/payload/attempt', async () => {
    const journal = createDebtJournal(7)
    journal.attempt(journal.stage({ kind: 'interest', target: 'plan', payload: { amount: 2 } }))
    const original = sessionStorage.getItem('personal-ledger:debt-write:v1:7')
    const { wrapper } = await host(DebtManagementView)
    vi.mocked(debtApi.plans).mockRejectedValueOnce(Error('刷新暂时失败'))
    await wrapper.find('[aria-label="刷新分期数据"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('刷新暂时失败')
    expect(wrapper.text()).toContain('上次操作结果尚未确认')
    expect(wrapper.text()).toContain('确认上次操作结果')
    expect(wrapper.find('[aria-label="分期余额概览"]').exists()).toBe(true)
    expect(wrapper.findAll('button').find(button => button.text().includes('新建计划'))?.attributes('disabled')).toBeDefined()
    expect(sessionStorage.getItem('personal-ledger:debt-write:v1:7')).toBe(original)
    expect(debtApi.send).not.toHaveBeenCalled()
  })

  it('F13 没有待确认请求时，刷新失败也会禁用新写，成功重载后恢复', async () => {
    const { wrapper } = await host(DebtManagementView)
    const newPlan = () => wrapper.findAll('button').find(button => button.text() === '新建计划')!
    expect(newPlan().attributes('disabled')).toBeUndefined()
    vi.mocked(debtApi.plans).mockRejectedValueOnce(Error('刷新失败后禁止新写'))
    await wrapper.get('[aria-label="刷新分期数据"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('刷新失败后禁止新写')
    expect(newPlan().attributes('disabled')).toBeDefined()
    expect(wrapper.find('[aria-label="分期余额概览"]').exists()).toBe(true)
    await newPlan().trigger('click')
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    await wrapper.findAll('button').find(button => button.text() === '重新加载')!.trigger('click')
    await flushPromises()
    expect(newPlan().attributes('disabled')).toBeUndefined()
    expect(wrapper.text()).not.toContain('刷新失败后禁止新写')
    expect(debtApi.send).not.toHaveBeenCalled()
    expect(sessionStorage.length).toBe(0)
  })

  it('F16 指定账户只显示其提醒，查看全部后解除范围且保留提醒视图', async () => {
    vi.mocked(accountApi.getList).mockResolvedValue({ list: cardFixtures } as never)
    vi.mocked(reminderApi.getList).mockResolvedValue([reminderFixture, {
      ...reminderFixture, id: 'reminder-b', name: '乙提醒', account_id: 'card-b',
    }] as never)
    const { wrapper, router } = await host(ReminderView, '/reminders?account_id=card-a&view=reminders')
    expect(wrapper.text()).toContain('甲提醒')
    expect(wrapper.text()).not.toContain('乙提醒')
    expect(wrapper.text()).toContain('甲账户')
    const all = wrapper.findAll('button').find(button => button.text() === '查看全部提醒')
    expect(all).toBeDefined()
    await all!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.account_id).toBeUndefined()
    expect(router.currentRoute.value.query.view).toBe('reminders')
    expect(wrapper.text()).toContain('乙提醒')
  })

  it('F17 可回看逐笔还款、无关联账户的凭证及实际关联交易，所有动作只读', async () => {
    vi.mocked(accountApi.getList).mockResolvedValue({ list: [{ id: 'bank', name: '到账账户', type: 'bank_card', current_balance: 1000 }] } as never)
    const records = vi.spyOn(lendingApi, 'getRecords').mockResolvedValue([
      { id: 'record-a', lending_id: 'loan', user_id: 7, type: 'repay', amount: 20,
        record_date: '2026-11-02T01:00:00Z', evidence: '["lendings/proof.pdf"]', remark: '现金归还',
        created_at: '2026-11-02T01:00:00Z', updated_at: '2026-11-02T01:00:00Z' },
      { id: 'record-b', lending_id: 'loan', user_id: 7, type: 'repay', amount: 30,
        record_date: '2026-11-03T01:00:00Z', account_id: 'bank', transaction_id: 'transaction-b', evidence: '',
        created_at: '2026-11-03T01:00:00Z', updated_at: '2026-11-03T01:00:00Z' },
    ])
    const detail = vi.spyOn(transactionApi, 'getById').mockResolvedValue({
      id: 'transaction-b', amount: 30, type: 'income', account_id: 'bank', account: { name: '到账账户' },
      transaction_date: '2026-11-03T01:00:00Z', remark: '真实关联回款', images: '', tags: '[]',
    } as never)
    const download = vi.spyOn(fileApi, 'download').mockResolvedValue()
    const { wrapper } = await host(LendingView)
    const trigger = wrapper.findAll('button').find(button => button.text() === '还款记录')
    expect(trigger).toBeDefined()
    await trigger!.trigger('click')
    await flushPromises()
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!
    expect(dialog.textContent).toContain('现金归还')
    expect(dialog.textContent).toContain('¥20.00')
    expect(dialog.textContent).toContain('2026-11-02')
    expect(dialog.textContent).toContain('未关联账户')
    expect(dialog.textContent).toContain('到账账户')
    expect(dialog.textContent).toContain('proof.pdf')
    expect(dialog.querySelector('[aria-label^="移除附件"]')).toBeNull()
    dialog.querySelector<HTMLButtonElement>('[aria-label="下载附件 proof.pdf"]')!.click()
    await flushPromises()
    expect(download).toHaveBeenCalledWith('lendings/proof.pdf')
    const viewTransaction = [...dialog.querySelectorAll('button')].find(button => button.textContent?.trim() === '查看关联交易')!
    expect(viewTransaction).toBeDefined()
    viewTransaction.click()
    await flushPromises()
    expect(dialog.textContent).toContain('真实关联回款')
    expect(dialog.textContent).toContain('到账账户')
    expect(detail.mock.calls[0]![0]).toBe('transaction-b')
    expect(records.mock.calls[0]![0]).toBe('loan')
    expect(lendingApi.recordRepayment).not.toHaveBeenCalled()
    expect(sessionStorage.length).toBe(0)
  })

  it('F17 记录加载失败保留重试，重新加载后显示记录', async () => {
    vi.spyOn(lendingApi, 'getRecords').mockRejectedValueOnce(Error('记录暂时不可用')).mockResolvedValue([])
    const { wrapper } = await host(LendingView)
    const trigger = wrapper.findAll('button').find(button => button.text() === '还款记录')
    expect(trigger).toBeDefined()
    await trigger!.trigger('click')
    await flushPromises()
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain('记录暂时不可用')
    const retry = [...dialog.querySelectorAll('button')].find(button => button.textContent?.trim() === '重新加载还款记录')!
    retry.click()
    await flushPromises()
    expect(dialog.textContent).toContain('暂无逐笔记录')
  })

  it('F18 跨午夜按自然日显示，已结清记录不再显示逾期', async () => {
    vi.setSystemTime(new Date(2026, 10, 4, 23, 30))
    vi.mocked(lendingApi.list).mockResolvedValue([
      { ...lending, due_date: new Date(2026, 10, 5, 0, 30).toISOString() },
      { ...lending, id: 'settled', is_settled: true, current_balance: 0, total_repaid: 100,
        due_date: new Date(2026, 10, 1).toISOString(), settled_at: new Date(2026, 10, 3, 12).toISOString() },
    ])
    const { wrapper } = await host(LendingView)
    expect(wrapper.text()).toContain('1 天后到期')
    expect(wrapper.text()).not.toContain('今天到期')
    await wrapper.findAll('button').find(button => button.text() === '已结清')!.trigger('click')
    expect(wrapper.text()).not.toContain('逾期')
    expect(wrapper.text()).toContain('2026/11/03')
  })

  it('F31 提醒真实表单阻止越界日期，首错聚焦，修正后提交', async () => {
    const send = vi.spyOn(reminderApi, 'create').mockResolvedValue({} as never)
    const dialog = await openReminderEditor()
    await setDialogField(dialog, '[name="name"]', '新提醒')
    await setDialogField(dialog, '[name="payment_day"]', '32')
    const form = dialog.querySelector('form')
    expect(form).not.toBeNull()
    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    const field = dialog.querySelector<HTMLInputElement>('[name="payment_day"]')!
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(field)
    expect(send).not.toHaveBeenCalled()
    await setDialogField(dialog, '[name="payment_day"]', '20')
    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ name: '新提醒', payment_day: 20 }))
  })

  it('F31 借贷表单首错聚焦，组合输入 Enter 不提交，结束输入后只提交一次', async () => {
    const send = vi.spyOn(lendingApi, 'create').mockResolvedValue(lending)
    const { wrapper } = await host(LendingView)
    await wrapper.findAll('button').find(button => button.text() === '记一笔借出')!.trigger('click')
    await flushPromises()
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!
    const form = dialog.querySelector('form')
    expect(form).not.toBeNull()
    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    const name = dialog.querySelector<HTMLInputElement>('[name="contact_name"]')!
    expect(document.activeElement).toBe(name)
    expect(name.getAttribute('aria-invalid')).toBe('true')
    await setDialogField(dialog, '[name="contact_name"]', '新联系人')
    await setDialogField(dialog, '[name="principal"]', '50')
    name.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    const enter = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })
    name.dispatchEvent(enter)
    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(enter.defaultPrevented).toBe(true)
    expect(send).not.toHaveBeenCalled()
    name.dispatchEvent(new Event('compositionend', { bubbles: true }))
    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]![0]).toMatchObject({ contact_name: '新联系人', principal: 50 })
  })

  it('F31 清空可选数值后按未填写提交，不把空字符串发送给数值字段', async () => {
    const send = vi.spyOn(reminderApi, 'create').mockResolvedValue({} as never)
    const dialog = await openReminderEditor()
    await setDialogField(dialog, '[name="name"]', '仅提醒')
    for (const name of ['billing_day', 'principal', 'current_balance', 'amount']) {
      await setDialogField(dialog, `[name="${name}"]`, '10')
      await setDialogField(dialog, `[name="${name}"]`, '')
    }
    const form = dialog.querySelector('form')!
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]![0]).toMatchObject({
      name: '仅提醒', billing_day: undefined, principal: undefined, current_balance: undefined, amount: undefined,
    })
  })

  it('F31 编辑提醒清空可选数值和取消关联时使用现有 PATCH 的 null 清除语义', async () => {
    vi.mocked(accountApi.getList).mockResolvedValue({ list: cardFixtures } as never)
    vi.mocked(reminderApi.getList).mockResolvedValue([{ ...reminderFixture, billing_day: 3 }] as never)
    const send = vi.spyOn(reminderApi, 'update').mockResolvedValue(reminderFixture as never)
    const { wrapper } = await host(ReminderView)
    await wrapper.get('[aria-label="编辑提醒 甲提醒"]').trigger('click')
    await flushPromises()
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!
    for (const name of ['billing_day', 'principal', 'current_balance', 'amount']) {
      await setDialogField(dialog, `[name="${name}"]`, '')
    }
    await setDialogField(dialog, '[aria-label="提醒关联账户"]', '', 'change')
    dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(send).toHaveBeenCalledExactlyOnceWith('reminder-a', expect.objectContaining({
      name: '甲提醒', account_id: null, billing_day: null, principal: null, current_balance: null, amount: null,
      interest_rate: undefined,
    }))
  })

  it('F31 明确填写的零金额保留为零', async () => {
    const send = vi.spyOn(reminderApi, 'create').mockResolvedValue({} as never)
    const dialog = await openReminderEditor()
    await setDialogField(dialog, '[aria-label="提醒关联账户"]', 'card-b', 'change')
    for (const name of ['principal', 'amount']) await setDialogField(dialog, `[name="${name}"]`, '0')
    dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      name: '乙账户', account_id: 'card-b', principal: 0, current_balance: 0, amount: 0,
    }))
  })

  it('F31 借贷还款表单定位无效金额与日期，修正后通过真实 submit 只发送原金额一次', async () => {
    const { wrapper } = await host(LendingView)
    await wrapper.findAll('button').find(button => button.text() === '还款')!.trigger('click')
    await flushPromises()
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!
    const form = dialog.querySelector('form')!
    const amount = await setDialogField(dialog, '[name="amount"]', '-1')
    await setDialogField(dialog, '[name="record_date"]', '')
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(document.activeElement).toBe(amount)
    expect(amount.getAttribute('aria-invalid')).toBe('true')
    expect(lendingApi.recordRepayment).not.toHaveBeenCalled()
    await setDialogField(dialog, '[name="amount"]', '25')
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(document.activeElement).toBe(dialog.querySelector('[name="record_date"]'))
    await setDialogField(dialog, '[name="record_date"]', '2026-11-04T12:30')
    amount.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(lendingApi.recordRepayment).not.toHaveBeenCalled()
    amount.dispatchEvent(new Event('compositionend', { bubbles: true }))
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(lendingApi.recordRepayment).toHaveBeenCalledTimes(1)
    expect(vi.mocked(lendingApi.recordRepayment).mock.calls[0]![1]).toMatchObject({ amount: 25, create_transaction: false })
    expect(sessionStorage.length).toBe(0)
  })

  it('F31 提醒还款表单支持首错焦点和 IME，未知起点仍可登记实际还款', async () => {
    vi.mocked(reminderApi.getList).mockResolvedValue([{ ...reminderFixture, principal: undefined }] as never)
    vi.mocked(accountApi.getList).mockResolvedValue({ list: [{ id: 'cash', name: '付款账户', type: 'cash', current_balance: 1000 }] } as never)
    const send = vi.spyOn(reminderApi, 'recordPayment').mockResolvedValue(reminderFixture as never)
    const { wrapper } = await host(ReminderView)
    const trigger = wrapper.findAll('button').find(button => button.text() === '+ 记录还款')
    expect(trigger).toBeDefined()
    await trigger!.trigger('click')
    await flushPromises()
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!
    const form = dialog.querySelector('form')!
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(document.activeElement).toBe(dialog.querySelector('[name="paymentAccountId"]'))
    await setDialogField(dialog, '[name="paymentAccountId"]', 'cash', 'change')
    await setDialogField(dialog, '[name="paymentPrincipalMode"]', 'repayment', 'change')
    const amount = dialog.querySelector<HTMLInputElement>('[name="paymentAmount"]')!
    amount.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(send).not.toHaveBeenCalled()
    amount.dispatchEvent(new Event('compositionend', { bubbles: true }))
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]?.slice(0, 5)).toEqual(['reminder-a', 100, 'cash', 100, 0])
    expect(sessionStorage.length).toBe(0)
  })

  it('F17 关联交易失败或已删除时保留原还款与附件，允许定向重试', async () => {
    vi.spyOn(lendingApi, 'getRecords').mockResolvedValue([{
      id: 'record-a', lending_id: 'loan', user_id: 7, type: 'repay', amount: 20,
      record_date: '2026-11-02T01:00:00Z', evidence: '["lendings/proof.pdf"]', transaction_id: 'transaction-a',
      created_at: '2026-11-02T01:00:00Z', updated_at: '2026-11-02T01:00:00Z',
    }])
    const detail = vi.spyOn(transactionApi, 'getById').mockRejectedValueOnce(Error('交易已删除或暂不可用')).mockResolvedValue({
      id: 'transaction-a', type: 'income', amount: 20, transaction_date: '2026-11-02T01:00:00Z', remark: '恢复关联交易',
    } as never)
    const { wrapper } = await host(LendingView)
    await wrapper.findAll('button').find(button => button.text() === '还款记录')!.trigger('click')
    await flushPromises()
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!
    const findButton = (text: string) => [...dialog.querySelectorAll('button')].find(button => button.textContent?.trim() === text)!
    findButton('查看关联交易').click()
    await flushPromises()
    expect(dialog.textContent).toContain('交易已删除或暂不可用')
    expect(dialog.textContent).toContain('¥20.00')
    expect(dialog.textContent).toContain('proof.pdf')
    findButton('重新加载关联交易').click()
    await flushPromises()
    expect(detail).toHaveBeenCalledTimes(2)
    expect(dialog.textContent).toContain('恢复关联交易')
    expect(lendingApi.recordRepayment).not.toHaveBeenCalled()
  })
})
