// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import ui from '@nuxt/ui/vue-plugin'
import { bindSessionPort } from '@/platform/session/port'
import { ledgerQueryClient } from '@/platform/query'
import { authApi } from '@/modules/identity'
import { accountApi } from '@/modules/accounts'
import { transactionApi } from '@/modules/transactions'
import { deferred } from '@/test/componentScript'
import LendingPage from './pages/LendingPage.vue'
import { lendingApi, type Lending } from './lendingApi'

const loan: Lending = { id: 'loan', user_id: 7, type: 'lend_out', contact_name: '待核对借款',
  principal: 100, current_balance: 80, total_repaid: 20, lend_date: '2026-11-01T00:00:00Z',
  is_settled: false, created_at: '', updated_at: '' }
const summary = { total_lend_out: 100, total_borrow_in: 0, active_lend_out: 1, active_borrow_in: 0,
  settled_lend_out: 0, settled_borrow_in: 0, total_receivable: 80, total_payable: 0, net_lending: 80 }
const record = { id: 'record', lending_id: loan.id, user_id: 7, type: 'repay' as const, amount: 20,
  record_date: '2026-11-02T00:00:00Z', transaction_id: 'transaction', created_at: '', updated_at: '' }
let wrapper: VueWrapper | undefined
const body = () => new DOMWrapper(document.body)
function button(label: string) {
  const target = body().findAll<HTMLButtonElement>('button').find(item => item.text().trim() === label)
  if (!target) throw Error(`Missing button: ${label}`)
  return target
}
beforeEach(() => {
  sessionStorage.clear()
  bindSessionPort({ userId: 7, accessToken: 'fixture', sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {} })
  vi.spyOn(authApi, 'getProfile').mockResolvedValue({ id: 7 } as never)
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 })
  vi.spyOn(lendingApi, 'list').mockResolvedValue([loan])
  vi.spyOn(lendingApi, 'getSummary').mockResolvedValue(summary)
  vi.spyOn(lendingApi, 'getRecords').mockResolvedValue([record])
  vi.spyOn(lendingApi, 'delete').mockResolvedValue(undefined)
  vi.spyOn(transactionApi, 'getById').mockResolvedValue({ id: 'transaction', type: 'income', amount: 20,
    transaction_date: record.record_date, spending_amount: 0, edit_version: 'original-version' } as never)
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  ledgerQueryClient.clear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})
async function start() {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/lendings', component: LendingPage }] })
  await router.push('/lendings')
  // Vue Router 5.7 persists an empty scroll map on initial navigation.
  expect(sessionStorage.getItem('vue-router:scroll')).toBe('{}')
  sessionStorage.removeItem('vue-router:scroll')
  wrapper = mount(LendingPage, { attachTo: document.body,
    global: { plugins: [createPinia(), router, ui, [VueQueryPlugin, { queryClient: ledgerQueryClient }]] } })
  await flushPromises()
  return wrapper
}

describe('T6.4 lending consumer state regressions', () => {
  it('exposes selection and changes the lending slice with the keyboard', async () => {
    await start()
    expect(button('借出').attributes('aria-pressed')).toBe('true')
    await button('借出').trigger('keydown', { key: 'ArrowRight' })
    expect(button('借入').attributes('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(button('借入').element)
    expect(body().text()).toContain('暂无借入记录')
    expect(lendingApi.list).toHaveBeenCalledTimes(1)
  })

  it('returns page retry focus to its result region after the error disappears', async () => {
    vi.mocked(lendingApi.list).mockRejectedValueOnce(Error('列表暂不可用'))
    await start()
    const retry = button('重新加载')
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(body().text()).toContain(loan.contact_name)
    expect(document.activeElement?.getAttribute('aria-label')).toBe('借贷记录')
    expect(lendingApi.list).toHaveBeenCalledTimes(2)
  })

  it('keeps deletion failure in the open dialog and blocks duplicate in-flight requests', async () => {
    const deletion = deferred<void>()
    vi.mocked(lendingApi.delete).mockReturnValueOnce(deletion.promise)
    await start()
    await body().get(`[aria-label="删除借款 ${loan.contact_name}"]`).trigger('click')
    await flushPromises()
    await button('删除').trigger('click')
    expect(button('删除中…').element.disabled).toBe(true)
    button('删除中…').element.click()
    expect(lendingApi.delete).toHaveBeenCalledTimes(1)
    deletion.reject(Error('模拟删除失败，请稍后重试'))
    await flushPromises()
    const dialog = body().get('[role="dialog"]')
    expect(dialog.get('[role="alert"]').text()).toContain('模拟删除失败')
    expect(button('删除').element.disabled).toBe(false)
    expect(body().text()).toContain(loan.contact_name)
  })

  it('restores records and linked-transaction retry focus without losing the original receipt', async () => {
    vi.mocked(lendingApi.getRecords).mockRejectedValueOnce(Error('记录暂不可用'))
    vi.mocked(transactionApi.getById).mockRejectedValueOnce(Error('交易暂不可用'))
    await start()
    await button('还款记录').trigger('click')
    await flushPromises()
    await vi.waitFor(() => expect(document.activeElement?.tagName).toBe('H2'))
    const retry = button('重新加载还款记录')
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(body().findAll('article')).toHaveLength(1)
    expect(document.activeElement?.getAttribute('aria-label')).toBe('逐笔还款记录')
    await button('查看关联交易').trigger('click')
    await flushPromises()
    const transactionRetry = button('重新加载关联交易')
    transactionRetry.element.focus()
    await transactionRetry.trigger('click')
    await flushPromises()
    expect(document.activeElement?.getAttribute('aria-label')).toBe('关联交易详情')
    expect(body().get('article').text()).toContain('计入消费 ¥0.00')
    expect(lendingApi.getRecords).toHaveBeenCalledTimes(2)
    expect(transactionApi.getById).toHaveBeenCalledTimes(2)
  })

  it('restores confirmation readiness inside the editor without submitting or discarding its draft', async () => {
    await start()
    vi.mocked(authApi.getProfile).mockRejectedValueOnce(Error('确认记录暂不可读'))
    const create = vi.spyOn(lendingApi, 'create').mockResolvedValue(loan)
    await button('记一笔借出').trigger('click')
    await flushPromises()
    await vi.waitFor(() => expect(document.activeElement?.tagName).toBe('H2'))
    const dialog = body().get('[role="dialog"]')
    const retry = dialog.findAll<HTMLButtonElement>('button').find(control => control.text().trim() === '重新读取确认记录')!
    expect(dialog.get('fieldset').element.matches(':disabled')).toBe(true)
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(document.activeElement?.getAttribute('aria-label')).toBe('借贷编辑')
    expect(dialog.get('fieldset').element.matches(':disabled')).toBe(false)
    expect(dialog.get<HTMLInputElement>('[name="principal"]').element.value).toBe('0')
    expect(create).not.toHaveBeenCalled()
    expect(sessionStorage.length).toBe(0)
  })
})
