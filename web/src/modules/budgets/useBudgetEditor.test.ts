import { effectScope, reactive } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Budget } from './api'
import type { Category } from '@/modules/classification'
import type { FamilyMember } from '@/modules/family'
import { deferred } from '@/test/componentScript'
import { useBudgetEditor, type BudgetEditorOptions, type BudgetMode } from './useBudgetEditor'
import { withBudgetQuery } from './__tests__/queryContext'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'

const { setRevision, getList, toast } = vi.hoisted(() => ({
  setRevision: vi.fn(),
  getList: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() }
}))
vi.mock('./api', () => ({ budgetApi: { setRevision, getList } }))
vi.mock('@/composables/useToast', () => ({ toast }))

const scopes: ReturnType<typeof effectScope>[] = []
beforeEach(() => vi.resetAllMocks())
afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))

const categories: Category[] = [
  { id: 'food', name: '餐饮', type: 'expense', icon: 'utensils', color: '#007aff', sort_order: 0, is_system: false },
  { id: 'travel', name: '交通', type: 'expense', icon: 'car', color: '#007aff', sort_order: 1, is_system: false },
  { id: 'salary', name: '工资', type: 'income', icon: 'wallet', color: '#007aff', sort_order: 2, is_system: true }
]
const members: FamilyMember[] = [
  { id: 'inactive', name: '停用成员', relationship: '', avatar: '', color: '', sort_order: 0, is_enabled: false, is_default: false },
  { id: 'parent', name: '家人', relationship: '', avatar: '', color: '#007aff', sort_order: 1, is_enabled: true, is_default: true }
]
const foodBudget: Budget = { id: 'food-budget', category_id: 'food', amount: 500, period: 'monthly', alert_threshold: 80, is_active: true }

function editor(mode: BudgetMode = 'total', budget: Budget | null = null, categoryBudgets: Budget[] = []) {
  const scope = effectScope()
  scopes.push(scope)
  const options = reactive<BudgetEditorOptions>({
    target: { mode, budget }, categories: [...categories],
    categoryBudgets, members: [...members],
    metadata: {
      contract_version: 1, month: '2026-11', current_month: '2026-11', next_month: '2026-12',
      month_timezone: 'UTC', month_utc_offset_seconds: 0, month_timezone_basis: 'server_local', unknown_scope_count: 0
    }
  })
  const saved = vi.fn()
  const { state } = withBudgetQuery(scope, () => useBudgetEditor(options, saved))
  return { ...state, options, saved, close: () => scope.stop() }
}

it.each([404, 409])('retains the same budget request after renewal HTTP %s without inventing a revision conflict', async status => {
  const e = editor()
  e.form.value.amount = '650.25'
  setRevision.mockRejectedValueOnce(new SessionUnavailableError(status)).mockResolvedValue({})
  await e.submitForm()
  expect(e.pendingRequest.value).not.toBeNull()
  expect(e.conflicted.value).toBe(false)
  e.form.value.amount = '999'
  await e.submitForm()
  expect(setRevision).toHaveBeenCalledTimes(2)
  expect(setRevision.mock.calls[1]?.[0]).toEqual(setRevision.mock.calls[0]?.[0])
})

it.each([408, 429])('retains the original unresolved payload, month and revision after business HTTP %s', async status => {
  const existing = { ...foodBudget, latest_revision: 7 }
  const e = editor('category', existing, [existing])
  e.form.value.amount = '650.25'
  const original = {
    category_id: 'food', amount: 650.25, alert_threshold: 80,
    effective_month: '2026-11', expected_revision: 7, is_active: true,
  }
  setRevision.mockRejectedValueOnce(Error('fixture 响应丢失'))
    .mockRejectedValueOnce(Object.assign(Error(`fixture HTTP ${status}`), { status }))
    .mockResolvedValue({})
  await e.submitForm()
  expect(e.pendingRequest.value).toEqual(original)
  e.form.value.amount = '999'
  e.form.value.categoryId = 'travel'
  e.form.value.effectiveMonth = '2026-12'
  e.options.target.budget!.latest_revision = 9
  await e.submitForm()
  expect(e.pendingRequest.value).toEqual(original)
  expect(e.draftLocked.value).toBe(true)
  expect(e.conflicted.value).toBe(false)
  expect(e.saved).not.toHaveBeenCalled()
  await e.submitForm()
  expect(setRevision.mock.calls.map(([payload]) => payload)).toEqual([original, original, original])
  expect(e.pendingRequest.value).toBeNull()
  expect(e.saved).toHaveBeenCalledOnce()
})

it.each([400, 422])('releases a definitively rejected budget request after business HTTP %s', async status => {
  const e = editor()
  e.form.value.amount = '650.25'
  setRevision.mockRejectedValue(Object.assign(Error(`fixture HTTP ${status}`), { status }))
  await e.submitForm()
  expect(e.pendingRequest.value).toBeNull()
  expect(e.draftLocked.value).toBe(false)
  expect(e.conflicted.value).toBe(false)
  expect(e.saved).not.toHaveBeenCalled()
})

it('keeps the entered amount and releases the saving lock after a failed save', async () => {
  const e = editor()
  e.form.value.amount = '650.25'
  setRevision.mockRejectedValue(Error('isolated failure'))
  await e.submitForm()
  expect(e.saved).not.toHaveBeenCalled()
  expect(e.form.value.amount).toBe('650.25')
  expect(e.saving.value).toBe(false)
  expect(toast.error).toHaveBeenCalledWith('isolated failure')

  setRevision.mockResolvedValue({})
  await e.submitForm()
  expect(e.saved).toHaveBeenCalledOnce()
  const request = { amount: 650.25, alert_threshold: 80, effective_month: '2026-11', expected_revision: 0, is_active: true }
  expect(setRevision.mock.calls.map(([payload]) => payload)).toEqual([request, request])
})

it('does not send a second save while the first is pending', async () => {
  const e = editor()
  const pending = deferred()
  setRevision.mockReturnValue(pending.promise)
  e.form.value.amount = '650'
  const first = e.submitForm()
  await e.submitForm()
  expect(setRevision).toHaveBeenCalledExactlyOnceWith({ amount: 650, alert_threshold: 80, effective_month: '2026-11', expected_revision: 0, is_active: true }, expect.any(Object))
  pending.resolve({})
  await first
  expect(e.saved).toHaveBeenCalledOnce()
})

it.each(['resolve', 'reject'] as const)('ignores a disposed editor when its earlier save completes with %s', async result => {
  const old = editor()
  const pending = deferred()
  setRevision.mockReturnValue(pending.promise)
  old.form.value.amount = '650'
  const first = old.submitForm()
  old.close()
  const current = editor()
  current.form.value.amount = '900'
  if (result === 'resolve') pending.resolve({})
  else pending.reject(Error('old failure'))
  await first
  expect(old.saved).not.toHaveBeenCalled()
  expect(current.saved).not.toHaveBeenCalled()
  expect(current.form.value.amount).toBe('900')
  expect(current.saving.value).toBe(false)
  expect(toast.success).not.toHaveBeenCalled()
  expect(toast.error).not.toHaveBeenCalled()
})

it('offers unused expense categories and keeps the existing category editable', () => {
  const current = editor('category', foodBudget, [foodBudget])
  expect(current.form.value.categoryId).toBe('food')
  expect(current.form.value.amount).toBe('500')
  expect(current.availableCategories.value.map(c => c.id)).toEqual(['food', 'travel'])
  const fresh = editor('category', null, [foodBudget])
  expect(fresh.form.value.categoryId).toBe('travel')
  expect(fresh.availableCategories.value.map(c => c.id)).toEqual(['travel'])
  expect(current.options.categories).toHaveLength(3)
})

it.each(['category', 'member-total', 'member-category'])('keeps the API scope for %s budgets', async mode => {
  const e = editor(mode === 'category' ? 'category' : 'member')
  if (mode !== 'category') expect(e.form.value.memberId).toBe('parent')
  if (mode === 'member-category') e.form.value.categoryId = 'food'
  e.form.value.amount = '120.25'
  await e.submitForm()
  expect(setRevision).toHaveBeenCalledExactlyOnceWith({
    amount: 120.25, alert_threshold: 80, effective_month: '2026-11', expected_revision: 0, is_active: true,
    ...(mode !== 'member-total' ? { category_id: 'food' } : {}),
    ...(mode !== 'category' ? { member_id: 'parent' } : {})
  }, expect.any(Object))
  expect(e.saved).toHaveBeenCalledOnce()
})

it.each(['', '0', '-1', 'Infinity', '1.001', '12junk'])('rejects invalid amount %s before a budget write', async amount => {
  const e = editor()
  e.form.value.amount = amount
  await e.submitForm()
  expect(e.saved).not.toHaveBeenCalled()
  expect(e.saving.value).toBe(false)
  expect(setRevision).not.toHaveBeenCalled()
})

it.each(['category', 'member'] as const)('does not turn a missing %s reference into a global total budget', async mode => {
  const e = editor(mode)
  e.form.value.amount = '100'
  if (mode === 'category') e.form.value.categoryId = ''
  else e.form.value.memberId = ''
  await e.submitForm()
  expect(e.saved).not.toHaveBeenCalled()
  expect(setRevision).not.toHaveBeenCalled()
})

it.each(['category', 'member-total', 'member-category'])('rebases only the reviewed %s scope after a conflict without replacing its draft', async scope => {
  const state = editor(scope === 'category' ? 'category' : 'member')
  state.form.value.amount = '650.25'
  if (scope === 'member-category') state.form.value.categoryId = 'food'
  const matching: Budget = {
    ...foodBudget, category_id: scope === 'member-total' ? null : 'food',
    member_id: scope === 'category' ? undefined : 'parent', amount: 900, latest_revision: 9,
  }
  getList.mockResolvedValue({
    total_budget: { ...matching, category_id: null, member_id: undefined, latest_revision: 12 },
    category_budgets: [matching],
    member_budgets: [{ ...matching, member_id: 'someone-else', latest_revision: 11 }, matching],
    metadata: state.options.metadata,
  })
  setRevision.mockRejectedValueOnce(Object.assign(Error('conflict'), { status: 409 })).mockResolvedValue({})
  await state.submitForm()
  await state.reloadLatest()
  expect(state.latestBudget.value?.amount).toBe(900)
  expect(state.form.value.amount).toBe('650.25')
  expect(state.draftLocked.value).toBe(true)
  await state.submitForm()
  expect(setRevision).toHaveBeenCalledTimes(1)
  state.resumeEditing()
  expect(state.draftLocked.value).toBe(false)
  await state.submitForm()
  expect(setRevision).toHaveBeenLastCalledWith({
    amount: 650.25, alert_threshold: 80, effective_month: '2026-11', expected_revision: 9, is_active: true,
    ...(scope !== 'member-total' ? { category_id: 'food' } : {}),
    ...(scope !== 'category' ? { member_id: 'parent' } : {}),
  }, expect.any(Object))
  expect(state.saved).toHaveBeenCalledOnce()
})

it('ignores a latest-version read after the conflicting editor is closed', async () => {
  const state = editor()
  state.form.value.amount = '650.25'
  setRevision.mockRejectedValueOnce(Object.assign(Error('conflict'), { status: 409 }))
  await state.submitForm()
  const pending = deferred()
  getList.mockReturnValueOnce(pending.promise)
  const reloading = state.reloadLatest()
  state.close()
  pending.resolve({
    total_budget: { ...foodBudget, category_id: null, latest_revision: 9 },
    category_budgets: [], member_budgets: [], metadata: state.options.metadata,
  })
  await reloading
  expect(state.latestLoaded.value).toBe(false)
  expect(state.latestBudget.value).toBeNull()
  expect(state.conflicted.value).toBe(true)
  expect(state.saved).not.toHaveBeenCalled()
})

it.each([0, 1, 7])('requires review before add overwrites an existing member at revision %s', async version => {
  const e = editor('member')
  const known: Budget = { id: 'existing', member_id: 'parent', category_id: null, amount: 500, alert_threshold: 80, latest_revision: version, is_active: true }
  e.options.memberBudgets = [known]
  e.form.value.amount = '650'
  await e.submitForm()
  expect(e.conflicted.value).toBe(true)
  expect(e.conflictReason.value).toBe('existing')
  expect(e.draftLocked.value).toBe(true)
  expect(e.conflictDraft.value?.amount).toBe('650')
  expect(toast.warning).toHaveBeenCalledWith('该范围已有预算，请核对当前额度后再编辑。')
  expect(setRevision).not.toHaveBeenCalled()
  getList.mockResolvedValue({ total_budget: null, category_budgets: [], member_budgets: [known], metadata: e.options.metadata })
  await e.reloadLatest()
  expect(e.latestBudget.value?.amount).toBe(500)
  expect(e.form.value.amount).toBe('650')
  await e.submitForm()
  expect(setRevision).not.toHaveBeenCalled()
  e.resumeEditing()
  expect(e.conflictReason.value).toBeNull()
  setRevision.mockResolvedValueOnce({})
  await e.submitForm()
  expect(setRevision).toHaveBeenCalledTimes(1)
  expect(setRevision.mock.calls[0]?.[0]).toMatchObject({ expected_revision: version, member_id: 'parent', amount: 650 })
  expect(e.saved).toHaveBeenCalledOnce()
})

it('leaves a new member-category scope available when the member total already exists', async () => {
  const e = editor('member')
  e.options.memberBudgets = [{ id: 'existing', member_id: 'parent', category_id: null, amount: 500, alert_threshold: 80, latest_revision: 1, is_active: true }]
  e.form.value.categoryId = 'food'
  e.form.value.amount = '650'
  setRevision.mockResolvedValueOnce({})
  await e.submitForm()
  expect(e.conflicted.value).toBe(false)
  expect(setRevision.mock.calls[0]?.[0]).toMatchObject({ expected_revision: 0, member_id: 'parent', category_id: 'food', amount: 650 })
  expect(e.saved).toHaveBeenCalledOnce()
})

it('refuses to review an allowance from a different month and retains the draft', async () => {
  const e = editor('member')
  const known: Budget = { ...foodBudget, member_id: 'parent', latest_revision: 8 }
  e.options.memberBudgets = [known]
  Object.assign(e.form.value, { amount: '650', categoryId: 'food', effectiveMonth: '2026-12' })
  await e.submitForm()
  expect(setRevision).not.toHaveBeenCalled()
  getList.mockResolvedValue({ total_budget: null, category_budgets: [], member_budgets: [known], metadata: e.options.metadata })
  await e.reloadLatest()
  expect(getList).toHaveBeenCalledWith('2026-12', expect.any(Object))
  expect(e.conflictError.value).toContain('月份')
  expect(e.latestLoaded.value).toBe(false)
  e.resumeEditing()
  await e.submitForm()
  expect(e.form.value.amount).toBe('650')
  expect(setRevision).not.toHaveBeenCalled()
})

it('reviews the selected month again if it changes after checking an existing allowance', async () => {
  const e = editor('member')
  const known: Budget = { ...foodBudget, member_id: 'parent', latest_revision: 8 }
  e.options.memberBudgets = [known]
  Object.assign(e.form.value, { amount: '650', categoryId: 'food' })
  await e.submitForm()
  const list = { total_budget: null, category_budgets: [], member_budgets: [known], metadata: e.options.metadata }
  getList.mockResolvedValueOnce(list)
  await e.reloadLatest()
  e.resumeEditing()
  expect(e.conflicted.value).toBe(false)

  e.form.value.effectiveMonth = '2026-12'
  await e.submitForm()
  expect(setRevision).not.toHaveBeenCalled()
  expect(e.latestLoaded.value).toBe(false)
  expect(e.conflictDraft.value?.effectiveMonth).toBe('2026-12')
  getList.mockResolvedValueOnce({
    ...list, metadata: { ...list.metadata, month: '2026-12' },
    member_budgets: [{ ...known, amount: 800, latest_revision: 9 }],
  })
  await e.reloadLatest()
  expect(e.latestBudget.value?.amount).toBe(800)
  e.resumeEditing()
  await e.submitForm()
  expect(setRevision).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    amount: 650, effective_month: '2026-12', expected_revision: 9,
  }), expect.any(Object))
})

it('requires review for an inactive existing member budget before an add write', async () => {
  const e = editor('member')
  const known: Budget = { id: 'inactive', member_id: 'parent', category_id: null, amount: 500, alert_threshold: 80, latest_revision: 0, is_active: false }
  e.options.memberBudgets = [known]
  e.form.value.amount = '650'
  await e.submitForm()
  expect(e.conflicted.value).toBe(true)
  expect(e.conflictReason.value).toBe('existing')
  expect(setRevision).not.toHaveBeenCalled()
  getList.mockResolvedValue({ total_budget: null, category_budgets: [], member_budgets: [known], metadata: e.options.metadata })
  await e.reloadLatest()
  expect(e.latestBudget.value?.amount).toBe(500)
  expect(e.latestBudget.value?.is_active).toBe(false)
  expect(e.form.value.amount).toBe('650')
  e.resumeEditing()
  setRevision.mockResolvedValueOnce({})
  await e.submitForm()
  expect(setRevision.mock.calls[0]?.[0]).toMatchObject({ expected_revision: 0, member_id: 'parent', amount: 650, is_active: true })
})

it('picks up a same-scope budget introduced by a list refresh before any write', async () => {
  const e = editor('member')
  e.form.value.amount = '650'
  e.options.memberBudgets = []
  await Promise.resolve()
  expect(e.conflicted.value).toBe(false)
  e.options.memberBudgets = [{ id: 'refreshed', member_id: 'parent', category_id: null, amount: 300, alert_threshold: 80, latest_revision: 4, is_active: true }]
  await e.submitForm()
  expect(setRevision).not.toHaveBeenCalled()
  expect(e.conflicted.value).toBe(true)
  expect(e.conflictReason.value).toBe('existing')
  expect(e.conflictDraft.value?.amount).toBe('650')
})

it('retries the original add request without re-entering the scope conflict', async () => {
  const e = editor('member')
  e.form.value.amount = '650'
  const request = { member_id: 'parent', amount: 650, alert_threshold: 80, effective_month: '2026-11', expected_revision: 0, is_active: true }
  setRevision.mockRejectedValueOnce(Object.assign(Error('response lost'), { status: 408 })).mockResolvedValueOnce({})
  await e.submitForm()
  expect(e.pendingRequest.value).toEqual(request)
  expect(e.conflicted.value).toBe(false)
  e.options.memberBudgets = [{ id: 'late', member_id: 'parent', category_id: null, amount: 300, alert_threshold: 80, latest_revision: 4, is_active: true }]
  e.form.value.amount = '999'
  await e.submitForm()
  expect(e.conflicted.value).toBe(false)
  expect(setRevision).toHaveBeenCalledTimes(2)
  expect(setRevision.mock.calls[1]?.[0]).toEqual(request)
  expect(e.saved).toHaveBeenCalledOnce()
})

it('ignores a latest-version read after an add-conflict editor is closed', async () => {
  const e = editor('member')
  const known: Budget = { id: 'existing', member_id: 'parent', category_id: null, amount: 500, alert_threshold: 80, latest_revision: 2, is_active: true }
  e.options.memberBudgets = [known]
  e.form.value.amount = '650'
  await e.submitForm()
  expect(e.conflicted.value).toBe(true)
  const pending = deferred()
  getList.mockReturnValueOnce(pending.promise)
  const reloading = e.reloadLatest()
  e.close()
  pending.resolve({ total_budget: null, category_budgets: [], member_budgets: [known], metadata: e.options.metadata })
  await reloading
  expect(e.latestLoaded.value).toBe(false)
  expect(e.latestBudget.value).toBeNull()
  expect(e.conflicted.value).toBe(true)
  expect(setRevision).not.toHaveBeenCalled()
  expect(e.saved).not.toHaveBeenCalled()
})
