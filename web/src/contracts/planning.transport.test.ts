import { describe, expect, it, vi } from 'vitest'
import { get, post } from '@/test/httpWireMock'
import { reminderApi } from '@/modules/liabilities'
import { budgetApi } from '@/modules/budgets'

vi.mock('@/platform/http/generatedRequest', () => import('@/test/httpWireMock'))

describe('planning request contracts', () => {
  it('sends the repayment retry identity in the reminder payment JSON', async () => {
    vi.mocked(post).mockResolvedValueOnce({
      id: 'debt-1', user_id: 1, name: '贷款提醒', account_id: null, loan_type: 'other', payment_day: 1,
      billing_day: null, advance_days: 3, amount: 110, principal: 1000, current_balance: 900,
      interest_rate: null, total_interest: null, total_paid: 110, interest_paid: 10, principal_spending_mode: '',
      start_date: null, target_date: null, paid_off_at: null, color: '#2563EB', remark: '', is_enabled: true,
      last_notified_at: null, evidence: '', created_at: '2026-11-04T01:00:00Z', updated_at: '2026-11-04T01:00:00Z',
    })
    await reminderApi.recordPayment('debt-1', 110, 'cash-1', 100, 10, 'payment-key')
    expect(post).toHaveBeenCalledWith('/reminders/debt-1/payment', {
      amount: 110, account_id: 'cash-1', principal_amount: 100, interest_amount: 10, idempotency_key: 'payment-key',
    })
  })

  it('sends the requested budget month as a query parameter', async () => {
    await budgetApi.getList('2026-04')
    expect(get).toHaveBeenCalledWith('/budgets', { params: { month: '2026-04' } })
  })
})
