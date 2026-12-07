import { effectScope, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { bindSessionPort } from '@/platform/session/port'
import { withBudgetQuery } from '@/modules/budgets/__tests__/queryContext'
import { deferred } from '@/test/componentScript'
import { toast } from '@/composables/useToast'
import { familyApi, type FamilyMember } from './api'
import { useFamilyEditor } from './useFamilyEditor'

const member: FamilyMember = { id: 'parent', name: '家人', relationship: '家庭成员', avatar: '/old.png', color: '#00FF00', sort_order: 0, is_default: true, is_enabled: true }
const scopes: ReturnType<typeof effectScope>[] = []
beforeEach(() => {
  vi.spyOn(familyApi, 'updateMember').mockResolvedValue(member)
  vi.spyOn(familyApi, 'deleteMember').mockResolvedValue()
  vi.spyOn(toast, 'success').mockReturnValue(1)
  vi.spyOn(toast, 'error').mockReturnValue(1)
})
afterEach(() => { scopes.splice(0).forEach(scope => scope.stop()); vi.restoreAllMocks() })
function editor() {
  const scope = effectScope()
  scopes.push(scope)
  return withBudgetQuery(scope, () => {
    bindSessionPort({ accessToken: 'fixture', userId: 7, sessionGeneration: 3, refresh: async () => false, clearSession() {}, onExpired() {} })
    return useFamilyEditor(ref([member]))
  }).state
}

it('exposes a field error without sending whitespace-only names', async () => {
  const state = editor()
  state.editMember(member)
  state.form.name = '   '
  await state.saveMember()
  expect(state.nameError?.value).toBe('请输入成员名称')
  expect(state.showMemberModal.value).toBe(true)
  expect(familyApi.updateMember).not.toHaveBeenCalled()
  expect(toast.error).not.toHaveBeenCalled()
})

it('retains failed input and persistent feedback, then clears it on retry success', async () => {
  const state = editor()
  vi.mocked(familyApi.updateMember).mockRejectedValueOnce(Error('暂时无法保存'))
  state.editMember(member)
  state.form.name = '修改后'
  await state.saveMember()
  expect(state.saveError?.value).toBe('暂时无法保存')
  expect(state.form.name).toBe('修改后')
  expect(state.saving.value).toBe(false)
  await state.saveMember()
  expect(state.showMemberModal.value).toBe(false)
  expect(state.saveError?.value).toBe('')
  expect(familyApi.updateMember).toHaveBeenLastCalledWith('parent', { name: '修改后', relationship: '家庭成员', color: '#00FF00', is_default: true, is_enabled: true }, expect.anything())
})

it('preserves even an empty legacy color on ordinary member edits', async () => {
  const state = editor()
  state.editMember({ ...member, color: '' })
  state.form.name = '只改名字'
  await state.saveMember()
  expect(familyApi.updateMember).toHaveBeenCalledWith('parent', expect.objectContaining({ name: '只改名字', color: '' }), expect.anything())
})

it('does not expose a late failure in a reopened editor', async () => {
  const state = editor(), pending = deferred<FamilyMember>()
  vi.mocked(familyApi.updateMember).mockReturnValueOnce(pending.promise)
  state.editMember(member)
  const saving = state.saveMember()
  state.showMemberModal.value = false
  state.addMember()
  pending.reject(Error('过期错误'))
  await saving
  expect(state.saveError?.value).toBe('')
  expect(state.nameError?.value).toBe('')
  expect(state.showMemberModal.value).toBe(true)
})

it('keeps disable errors in the confirmation and clears them on reopening', async () => {
  const state = editor()
  state.memberToDisable.value = member
  vi.mocked(familyApi.deleteMember).mockRejectedValueOnce(Error('暂时无法停用'))
  await state.disableMember()
  expect(state.disableError?.value).toBe('暂时无法停用')
  expect(state.memberToDisable.value?.id).toBe('parent')
  state.memberToDisable.value = null
  state.memberToDisable.value = member
  expect(state.disableError?.value).toBe('')
})
