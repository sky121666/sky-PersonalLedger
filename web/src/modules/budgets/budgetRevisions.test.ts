import { effectScope, reactive } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useBudgetEditor } from './useBudgetEditor'
import { withBudgetQuery } from './__tests__/queryContext'

const { setRevision, setTotal, setCategory, toast } = vi.hoisted(() => ({
  setRevision: vi.fn(), setTotal: vi.fn(), setCategory: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() }
}))
vi.mock('./api', () => ({ budgetApi: { setRevision, setTotal, setCategory } }))
vi.mock('@/composables/useToast', () => ({ toast }))

const scopes: ReturnType<typeof effectScope>[] = []
beforeEach(() => vi.resetAllMocks())
afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))

function editor(withContract = true, action?: 'stop') {
  const scope = effectScope()
  scopes.push(scope)
  const options = reactive({
    target: { mode: 'total' as const, action, budget: {
      id: 'total', category_id: null, amount: 100, alert_threshold: 75, period: 'monthly',
      is_active: true, latest_revision: 5, scope_basis: 'recorded' as const
    } },
    categories: [], categoryBudgets: [], memberBudgets: [], members: [],
    metadata: withContract ? {
      contract_version: 1, month: '2026-10', current_month: '2026-11', next_month: '2026-12',
      month_timezone: 'UTC', month_utc_offset_seconds: 0, month_timezone_basis: 'server_local' as const,
      unknown_scope_count: 0
    } : undefined
  })
  const saved = vi.fn()
  return { ...withBudgetQuery(scope, () => useBudgetEditor(options, saved)).state, options, saved }
}

it('records the explicitly selected effective month with the latest scope revision, without a legacy write', async () => {
  const e = editor()
  e.form.value.amount = '250.25'
  Object.assign(e.form.value, { effectiveMonth: '2026-12', alertThreshold: 75 })
  await e.submitForm()
  expect(setRevision).toHaveBeenCalledExactlyOnceWith({
    amount: 250.25, alert_threshold: 75, expected_revision: 5, effective_month: '2026-12', is_active: true
  }, expect.any(Object))
  expect(setTotal).not.toHaveBeenCalled()
  expect(setCategory).not.toHaveBeenCalled()
  expect(e.saved).toHaveBeenCalledOnce()
})

it('blocks a legacy backend instead of silently saving a global template', async () => {
  const e = editor(false)
  e.form.value.amount = '250'
  await e.submitForm()
  expect(setTotal).not.toHaveBeenCalled()
  expect(setCategory).not.toHaveBeenCalled()
  expect(setRevision).not.toHaveBeenCalled()
  expect(e.saved).not.toHaveBeenCalled()
  expect(toast.warning).toHaveBeenCalled()
})

it('retries the same payload and expected revision after an unknown result even if draft values change', async () => {
  const e = editor()
  e.form.value.amount = '250'
  Object.assign(e.form.value, { effectiveMonth: '2026-11', alertThreshold: 75 })
  setRevision.mockRejectedValueOnce(Error('response lost')).mockResolvedValueOnce({})
  await e.submitForm()
  e.form.value.amount = '999'
  Object.assign(e.form.value, { effectiveMonth: '2026-12' })
  await e.submitForm()
  expect(setRevision.mock.calls.map(([payload]) => payload)).toEqual([
    { amount: 250, alert_threshold: 75, expected_revision: 5, effective_month: '2026-11', is_active: true },
    { amount: 250, alert_threshold: 75, expected_revision: 5, effective_month: '2026-11', is_active: true }
  ])
  expect(e.saved).toHaveBeenCalledOnce()
})

it('does not create a rule for a historical effective month', async () => {
  const e = editor()
  e.form.value.amount = '250'
  Object.assign(e.form.value, { effectiveMonth: '2026-10' })
  await e.submitForm()
  expect(setRevision).not.toHaveBeenCalled()
  expect(setTotal).not.toHaveBeenCalled()
  expect(e.saved).not.toHaveBeenCalled()
})

it('uses the explicit stop revision and never deletes history', async () => {
  const e = editor(true, 'stop')
  e.form.value.effectiveMonth = '2026-12'
  await e.submitForm()
  expect(setRevision).toHaveBeenCalledExactlyOnceWith({
    amount: 0, alert_threshold: 75, expected_revision: 5, effective_month: '2026-12', is_active: false
  }, expect.any(Object))
})

it('requires a reload on a version conflict instead of issuing a replacement write', async () => {
  const e = editor()
  e.form.value.amount = '250'
  setRevision.mockRejectedValueOnce(Object.assign(Error('conflict'), { status: 409 }))
  await e.submitForm()
  expect(e.conflicted.value).toBe(true)
  e.options.target.budget.latest_revision = 6
  await e.submitForm()
  expect(setRevision).toHaveBeenCalledOnce()
  expect(e.saved).not.toHaveBeenCalled()
})

it('retains a confirmed retry after the server month metadata changes', async () => {
  const e = editor()
  e.form.value.amount = '250'
  e.form.value.effectiveMonth = '2026-11'
  setRevision.mockRejectedValueOnce(Error('lost response')).mockResolvedValueOnce({})
  await e.submitForm()
  e.options.metadata!.current_month = '2026-12'
  e.options.metadata!.next_month = '2027-01'
  await e.submitForm()
  expect(setRevision.mock.calls[1]).toEqual(setRevision.mock.calls[0])
  expect(e.saved).toHaveBeenCalledOnce()
})

it('accepts the decimal text retained by the budget input', async () => {
  const e = editor()
  Object.assign(e.form.value, { amount: '250.25' })
  await e.submitForm()
  expect(setRevision).toHaveBeenCalledExactlyOnceWith({
    amount: 250.25, alert_threshold: 75, expected_revision: 5, effective_month: '2026-11', is_active: true
  }, expect.any(Object))
})
