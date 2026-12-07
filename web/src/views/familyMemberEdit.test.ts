import { ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FamilyMember, SaveFamilyMemberParams } from '@/modules/family'
import { componentScript, flushWork } from '@/test/componentScript'
import { deferred } from '@/test/componentScript'
import { queryHarness } from '@/modules/accounts/__tests__/queryHarness'

const activeViews: ReturnType<typeof componentScript>[] = []
afterEach(() => activeViews.splice(0).forEach(view => view.unmount()))

const defaultMember: FamilyMember = {
  id: 'member-original',
  name: '原成员',
  relationship: 'self',
  avatar: '/uploads/1/avatars/member/original.png',
  color: '#2563EB',
  sort_order: 0,
  is_default: true,
  is_enabled: true,
}

function familyEditor(rejectUpdate = false) {
  const writes: { id: string; payload: SaveFamilyMemberParams }[] = []
  const toast = { success: vi.fn(), error: vi.fn() }
  const query = queryHarness()
  const updateMember = vi.fn(async (id: string, payload: SaveFamilyMemberParams) => {
    if (rejectUpdate) throw Error('默认成员必须启用，请先启用成员或取消默认')
    writes.push({ id, payload: { ...payload } })
    return { ...defaultMember, ...payload }
  })
  const familyApi = {
    listMembers: async () => [defaultMember],
    getSummary: async () => ({ month: '2026-11', total_expense: 0, members: [] }),
    getStatistics: async () => ({ month: '2026-11', total_expense: 0, members: [] }),
    updateMember,
  }
  const budgetApi = { getList: async () => ({ member_budgets: [] }) }
  const view = componentScript('modules/family/pages/FamilyPage.vue', [
    'editMember', 'saveMember', 'form', 'showMemberModal', 'saving',
  ], {
    ...query.mocks,
    './api': { familyApi, budgetApi },
    '@/composables/useToast': { toast },
    '@/composables/useAnalysisMonth': { useAnalysisMonth: () => ref('2026-11') },
  }, {}, { document: { querySelector: () => null } })
  const dispose = () => { view.unmount(); query.dispose() }
  activeViews.push({ ...view, unmount: dispose })
  return { ...view, unmount: dispose, writes, toast, updateMember }
}

describe('family member edit state', () => {
  it('clears the default choice when the current default is disabled', async () => {
    const view = familyEditor()
    view.entry.editMember(defaultMember)
    view.entry.form.is_enabled = false
    await flushWork()
    expect(view.entry.form.is_default).toBe(false)

    await view.entry.saveMember()
    expect(view.writes).toEqual([{
      id: 'member-original',
      payload: { name: '原成员', relationship: 'self', color: '#2563EB', is_default: false, is_enabled: false },
    }])
    expect(view.entry.showMemberModal.value).toBe(false)
  })

  it('keeps a contradictory edit open with an actionable error', async () => {
    const view = familyEditor()
    view.entry.editMember(defaultMember)
    view.entry.form.is_enabled = false
    await flushWork()
    view.entry.form.is_default = true

    await view.entry.saveMember()
    expect(view.writes).toEqual([])
    expect(view.entry.showMemberModal.value).toBe(true)
    expect(view.entry.form.is_enabled).toBe(false)
    expect(view.toast.error).toHaveBeenCalledWith('默认成员必须启用，请先启用成员或取消默认')
    expect(view.entry.saving.value).toBe(false)
  })

  it('omits the existing avatar when only ordinary member fields change', async () => {
    const view = familyEditor()
    view.entry.editMember(defaultMember)
    view.entry.form.name = '改名成员'

    await view.entry.saveMember()
    expect(view.writes).toEqual([{
      id: 'member-original',
      payload: { name: '改名成员', relationship: 'self', color: '#2563EB', is_default: true, is_enabled: true },
    }])
    expect(view.writes[0]!.payload).not.toHaveProperty('avatar')
  })

  it('retains editable fields when the server rejects the member state', async () => {
    const view = familyEditor(true)
    view.entry.editMember(defaultMember)
    view.entry.form.name = '待修正成员'

    await view.entry.saveMember()
    expect(view.entry.showMemberModal.value).toBe(true)
    expect(view.entry.form.name).toBe('待修正成员')
    expect(view.entry.saving.value).toBe(false)
    expect(view.toast.error).toHaveBeenCalledWith('默认成员必须启用，请先启用成员或取消默认')
    expect(view.toast.success).not.toHaveBeenCalled()
  })

  it('does not restore the default choice when a disabled member is enabled again', async () => {
    const view = familyEditor()
    view.entry.editMember(defaultMember)
    view.entry.form.is_enabled = false
    await flushWork()
    view.entry.form.is_enabled = true
    await flushWork()

    expect(view.entry.form.is_default).toBe(false)
  })

  it.each(['resolve', 'reject'] as const)('ignores a disposed editor after its earlier save %s', async outcome => {
    const view = familyEditor()
    const pending = deferred<FamilyMember>()
    view.updateMember.mockReturnValueOnce(pending.promise)
    view.entry.editMember(defaultMember)
    view.entry.form.name = '待保存成员'
    const saving = view.entry.saveMember()
    view.unmount()
    if (outcome === 'resolve') pending.resolve({ ...defaultMember, name: '待保存成员' })
    else pending.reject(Error('obsolete failure'))
    await saving
    expect(view.toast.success).not.toHaveBeenCalled()
    expect(view.toast.error).not.toHaveBeenCalled()
  })
})
