import { effectScope, reactive, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { currentQueryIdentity, ledgerQueryKey } from '@/platform/query'
import { bindSessionPort } from '@/platform/session/port'
import { withBudgetQuery } from '@/modules/budgets/__tests__/queryContext'
import { deferred, flushWork } from '@/test/componentScript'
import { toast } from '@/composables/useToast'
import { familyApi, type FamilyMember, type FamilySummary } from './api'
import { useFamilyData, useFamilyMembers } from './queries'
import { familyCommands } from './commands'
import { useFamilyEditor } from './useFamilyEditor'

const scopes: ReturnType<typeof effectScope>[] = []
const session = reactive({ userId: 7, sessionGeneration: 3 })
const member: FamilyMember = {
  id: 'parent', name: '家人', relationship: '家人', avatar: '/original.png', color: '#007aff',
  sort_order: 0, is_default: true, is_enabled: true,
}
beforeEach(() => {
  session.userId = 7
  session.sessionGeneration = 3
  vi.spyOn(familyApi, 'listMembers').mockResolvedValue([member])
  vi.spyOn(familyApi, 'getSummary').mockImplementation(async month => ({
    month: month!, period: 'month', label: month!, total_expense: 125, members: [],
  }))
  vi.spyOn(familyApi, 'getStatistics').mockImplementation(async month => ({
    month: month!, period: 'month', label: month!, total_expense: 125, members: [],
  }))
  vi.spyOn(familyApi, 'updateMember').mockResolvedValue(member)
  vi.spyOn(familyApi, 'deleteMember').mockResolvedValue()
  vi.spyOn(toast, 'success').mockReturnValue(1)
  vi.spyOn(toast, 'error').mockReturnValue(1)
})
afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  vi.restoreAllMocks()
})
function host<T>(action: () => T) {
  const scope = effectScope()
  scopes.push(scope)
  return withBudgetQuery(scope, () => {
    bindSessionPort({
      accessToken: 'fixture', get userId() { return session.userId },
      get sessionGeneration() { return session.sessionGeneration },
      refresh: async () => false, clearSession() {}, onExpired() {},
    })
    return action()
  })
}

it('keeps successful monthly facts and cached members on a partial member failure, then recovers', async () => {
  const { state } = host(() => useFamilyData(ref('2026-11')))
  await flushWork()
  vi.mocked(familyApi.listMembers).mockRejectedValueOnce(Error('member unavailable'))
  await state.loadData()
  expect(state.summary.value?.total_expense).toBe(125)
  expect(state.statistics.value?.total_expense).toBe(125)
  expect(state.members.value).toEqual([member])
  expect(state.loadError.value).toBe('member unavailable')
  await state.loadData()
  expect(state.loadError.value).toBe('')
})

it('cancels the previous month and prevents a late summary from replacing the selected month', async () => {
  const pending = deferred<FamilySummary>()
  vi.mocked(familyApi.getSummary).mockReturnValueOnce(pending.promise)
  const month = ref('2026-10')
  const { state } = host(() => useFamilyData(month))
  const signal = vi.mocked(familyApi.getSummary).mock.calls[0]![1]!.signal as AbortSignal
  month.value = '2026-11'
  await flushWork()
  expect(signal.aborted).toBe(true)
  pending.resolve({ month: '2026-10', total_expense: 999, members: [] })
  await flushWork()
  expect(state.summary.value).toMatchObject({ month: '2026-11', total_expense: 125 })
})

it('shares member reads and invalidates related facts after an edit without resending an avatar', async () => {
  const { state, client } = host(() => ({ first: useFamilyMembers(), second: useFamilyMembers() }))
  await flushWork()
  expect(state.first.data.value).toEqual([member])
  expect(state.second.data.value).toEqual([member])
  expect(familyApi.listMembers).toHaveBeenCalledTimes(1)
  const identity = currentQueryIdentity()
  const budgetKey = ledgerQueryKey(identity, 'budgets', 'list', { month: '2026-11' })
  client.setQueryData(budgetKey, { member_budgets: [] })
  await familyCommands.save(identity, member.id, { name: '新名称', is_enabled: false, is_default: false }, client)
  expect(familyApi.updateMember).toHaveBeenCalledExactlyOnceWith('parent',
    { name: '新名称', is_enabled: false, is_default: false }, expect.objectContaining({ _sessionGeneration: 3 }))
  expect(familyApi.listMembers).toHaveBeenCalledTimes(2)
  expect(client.getQueryState(budgetKey)?.isInvalidated).toBe(true)
})

it('clears the previous owner facts and editor state when the session changes during a save', async () => {
  const pending = deferred<FamilyMember>()
  vi.mocked(familyApi.updateMember).mockReturnValueOnce(pending.promise)
  const { state } = host(() => {
    const data = useFamilyData(ref('2026-11'))
    return { data, editor: useFamilyEditor(data.members) }
  })
  await flushWork()
  state.editor.editMember(member)
  state.editor.form.name = '待保存成员'
  const saving = state.editor.saveMember()
  const nextSummary = deferred<FamilySummary>()
  vi.mocked(familyApi.getSummary).mockReturnValueOnce(nextSummary.promise)
  session.userId = 8
  session.sessionGeneration = 4
  await flushWork()
  expect(state.data.summary.value).toBeNull()
  expect(state.editor.showMemberModal.value).toBe(false)
  expect(state.editor.form.name).toBe('')
  pending.resolve(member)
  await saving
  expect(toast.success).not.toHaveBeenCalled()
  expect(toast.error).not.toHaveBeenCalled()
  nextSummary.resolve({ month: '2026-11', total_expense: 20, members: [] })
  await flushWork()
  expect(state.data.summary.value?.total_expense).toBe(20)
})
