import { beforeEach, expect, it, vi } from 'vitest'
import { reminderApi } from '@/modules/liabilities'
import { bindSessionPort } from '@/platform/session/port'
import { get, post, patch } from '@/test/httpWireMock'
vi.mock('@/platform/http/generatedRequest', () => import('@/test/httpWireMock'))

const policy = {
  spending_policy_version: 1 as const,
  principal_spending_mode: 'repayment' as const,
  interest_spending_mode: 'new_expense' as const,
}

beforeEach(() => {
  vi.resetAllMocks()
  bindSessionPort({ accessToken: 'fixture', userId: 1, sessionGeneration: 0,
    refresh: async () => false, clearSession() {}, onExpired() {} })
  get.mockResolvedValue({ reminder_spending_policy_version: 1 })
  post.mockResolvedValue({})
  patch.mockResolvedValue({})
})

it.each([{}, { reminder_spending_policy_version: 0 }, { reminder_spending_policy_version: 2 }])(
  'blocks a new policy payment when the backend has not confirmed version 1: %j', async capabilities => {
    get.mockResolvedValue(capabilities)
    await expect(reminderApi.recordPayment('r1', 1020, 'cash', 1000, 20, 'same-key', policy)).rejects.toThrow(/服务|口径/)
    expect(post).not.toHaveBeenCalled()
  },
)

it('does not post a new payment after a capability lookup fails', async () => {
  get.mockRejectedValue(Error('offline'))
  await expect(reminderApi.recordPayment('r1', 1020, 'cash', 1000, 20, 'same-key', policy)).rejects.toThrow()
  expect(post).not.toHaveBeenCalled()
})

it('sends the explicit policy with the real full payment after capability confirmation', async () => {
  await reminderApi.recordPayment('r1', 1020, 'cash', 1000, 20, 'same-key', policy)
  expect(get).toHaveBeenCalledWith('/debt/capabilities')
  expect(post).toHaveBeenCalledExactlyOnceWith('/reminders/r1/payment', {
    amount: 1020, account_id: 'cash', principal_amount: 1000, interest_amount: 20,
    idempotency_key: 'same-key', ...policy,
  })
})

it('replays a legacy pending request without adding fields or requiring new capabilities', async () => {
  get.mockRejectedValue(Error('old backend'))
  await reminderApi.recordPayment('r1', 1020, 'cash', 1000, 20, 'legacy-key')
  expect(get).not.toHaveBeenCalled()
  expect(post).toHaveBeenCalledExactlyOnceWith('/reminders/r1/payment', {
    amount: 1020, account_id: 'cash', principal_amount: 1000, interest_amount: 20,
    idempotency_key: 'legacy-key',
  })
})

it('does not silently save a principal default on an old backend', async () => {
  get.mockResolvedValue({})
  await expect(reminderApi.update('r1', { principal_spending_mode: 'on_payment' })).rejects.toThrow()
  expect(patch).not.toHaveBeenCalled()
})

it.each(['' as const, null])('clears the principal default with an explicit PATCH value %j', async value => {
  await reminderApi.update('r1', { principal_spending_mode: value })
  expect(patch).toHaveBeenCalledExactlyOnceWith('/reminders/r1', { principal_spending_mode: value })
})

it('keeps a zero contribution split explicit and rejects invalid policy/account before posting', async () => {
  await reminderApi.recordPayment('r1', 1000, 'cash', 1000, 0, 'same-key', policy)
  expect(post.mock.calls[0]?.[1]).toMatchObject({ principal_amount: 1000, interest_amount: 0 })
  post.mockClear()
  await expect(reminderApi.recordPayment('r1', 1000, '', 1000, 0, 'key', policy)).rejects.toThrow()
  expect(post).not.toHaveBeenCalled()
})
