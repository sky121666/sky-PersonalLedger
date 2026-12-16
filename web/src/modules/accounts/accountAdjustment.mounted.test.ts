// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { mockAdjustmentDatabase } from './__tests__/adjustmentDatabase'
import { bindSessionPort } from '@/platform/session/port'
import { currentQueryIdentity } from '@/platform/query'
import { transactionDraftDatabase } from '@/platform/storage/ledgerDatabase'
import { generatedRequest } from '@/platform/http/generatedRequest'
import { adjustmentCents, adjustmentDifference, adjustmentIntent, canAdjust } from './accountAdjustment'
import AccountAdjustmentDialog from './components/AccountAdjustmentDialog.vue'
import type { Account } from './api'

vi.mock('@/platform/http/generatedRequest', () => ({ generatedRequest: vi.fn() }))
const post = vi.mocked(generatedRequest)
const account = { id: 'cash', name: '钱包', current_balance: 1.23, type: 'cash', is_archived: false } as Account
const receipt = { code: 0, data: { account_id: 'cash', balance_before: 1.23, balance_after: 0,
  difference: -1.23, log_id: 'receipt' } }
const open = () => mount(AccountAdjustmentDialog, { props: { account, trigger: null },
    global: { stubs: { AppDialog: { template: '<section><slot/><slot name="footer"/></section>' } } } })
let generation = 1
beforeEach(() => {
  mockAdjustmentDatabase()
  generation = 1
  bindSessionPort({ userId: 7, accessToken: null, get sessionGeneration() { return generation },
    refresh: async () => false, clearSession() {}, onExpired() {} })
})
afterEach(() => { vi.restoreAllMocks(); sessionStorage.clear(); post.mockReset() })

it('rejects debt, archives, fractional cents and out-of-range differences', () => {
  for (const type of ['credit', 'loan', 'receivable', 'payable', 'mortgage'] as const) {
    expect(canAdjust({ ...account, type })).toBe(false)
  }
  expect(canAdjust({ ...account, is_archived: true })).toBe(false)
  expect(canAdjust({ ...account, debt_tracking_mode: 'managed' })).toBe(false)
  for (const amount of ['', '0.001', '1e2', '90071992547409.92']) expect(adjustmentCents(amount)).toBeNull()
  expect(adjustmentDifference(-50000000000000, '50000000000000')).toBeNull()
  expect(adjustmentDifference(0.3, '0.29')).toBe(-1)
})

it('previews a zero balance, confirms separately, and recovers an unknown result on reopen', async () => {
  const dialog = open()
  await flushPromises()
  await dialog.get('#adjustment-actual').setValue('0')
  await dialog.get('input[maxlength]').setValue('清点现金')
  expect(dialog.text()).toContain('-1.23 元')
  await dialog.get('form').trigger('submit')
  expect(post).not.toHaveBeenCalled()
  post.mockResolvedValueOnce({ code: 0, data: {} })
  await dialog.get('form').trigger('submit')
  await flushPromises()
  expect(dialog.emitted('saved')).toBeUndefined()
  expect(post.mock.calls[0]?.[0]).toMatchObject({ url: '/accounts/cash/adjustments', method: 'POST',
    data: { actual_balance: 0, expected_balance: 1.23, reason: '清点现金', request_id: expect.any(String) } })
  dialog.unmount()
  sessionStorage.clear()
  const retry = open()
  await flushPromises()
  expect(retry.text()).toContain('重试原请求')
  post.mockResolvedValueOnce(receipt)
  await retry.get('form').trigger('submit')
  await flushPromises()
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0])
  expect(retry.emitted('saved')).toHaveLength(1)
  expect(sessionStorage.length).toBe(0)
  retry.unmount()
})

it('isolates in-flight requests and stale snapshots', async () => {
  const intent = adjustmentIntent(account, currentQueryIdentity())
  post.mockRejectedValueOnce({ status: 409, code: 40900 })
  await expect(intent.submit('0', '核对', null)).rejects.toMatchObject({ code: 40900 })
  expect(await intent.pending()).toBeNull()
  post.mockResolvedValueOnce(receipt)
  const attempt = intent.submit('0', '核对', null)
  const duplicate = intent.submit('0', '核对', null)
  await expect(duplicate).rejects.toThrow()
  await attempt
  generation++
  expect(intent.current()).toBe(false)
  expect(await adjustmentIntent(account, currentQueryIdentity()).pending()).toBeNull()
  await expect(intent.submit('0', '核对', null)).rejects.toThrow()
  expect(post).toHaveBeenCalledTimes(2)
})

it('blocks unreadable records and never dispatches when the durable write fails', async () => {
  vi.mocked(transactionDraftDatabase.read).mockResolvedValueOnce({ payload: {} })
  const broken = open()
  await flushPromises()
  expect(broken.get('[role=alert]').text()).toContain('无法读取')
  expect(broken.get('[type=submit]').attributes('disabled')).toBeDefined()
  broken.unmount()

  const dialog = open()
  await flushPromises()
  await dialog.get('#adjustment-actual').setValue('0')
  await dialog.get('input[maxlength]').setValue('核对')
  await dialog.get('form').trigger('submit')
  vi.mocked(transactionDraftDatabase.change).mockRejectedValueOnce(Error('quota'))
  await dialog.get('form').trigger('submit')
  await flushPromises()
  expect(post).not.toHaveBeenCalled()
  expect(dialog.get('[role=alert]').text()).toContain('未能提交')
  expect(dialog.emitted('saved')).toBeUndefined()
  dialog.unmount()
})

it('does not report success or unlock a new request when cleanup fails', async () => {
  const dialog = open()
  await flushPromises()
  await dialog.get('#adjustment-actual').setValue('0')
  await dialog.get('input[maxlength]').setValue('核对')
  await dialog.get('form').trigger('submit')
  post.mockImplementationOnce(async () => {
    vi.mocked(transactionDraftDatabase.change).mockRejectedValueOnce(Error('quota'))
    return receipt
  })
  await dialog.get('form').trigger('submit')
  await flushPromises()
  expect(dialog.emitted('saved')).toBeUndefined()
  expect(dialog.get('[role=alert]').text()).toContain('未能更新')
  expect(dialog.get('[type=submit]').attributes('disabled')).toBeDefined()
  dialog.unmount()
  const next = open()
  await flushPromises()
  expect(next.text()).toContain('重试原请求')
  expect(post).toHaveBeenCalledTimes(1)
  next.unmount()
})
