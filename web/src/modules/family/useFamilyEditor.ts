import { onScopeDispose, reactive, ref, watch, type Ref } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import { useQueryIdentity } from '@/platform/query'
import { toast } from '@/composables/useToast'
import { createFormSubmission } from '@/utils/formSubmission'
import type { FamilyMember } from './api'
import { familyCommands } from './commands'

export function useFamilyEditor(members: Ref<FamilyMember[]>) {
  const identity = useQueryIdentity()
  const client = useQueryClient()
  const showMemberModal = ref(false)
  const memberEditor = ref(false)
  const editingId = ref<string | null>(null)
  const memberToDisable = ref<FamilyMember | null>(null)
  const submission = createFormSubmission()
  const disableSubmission = createFormSubmission()
  const saving = submission.saving
  const disablingMember = disableSubmission.saving
  const nameError = ref('')
  const saveError = ref('')
  const disableError = ref('')
  let editorOwner = identity.value
  const form = reactive({
    name: '', relationship: '', color: '#2563EB', is_default: false, is_enabled: true,
  })

  function resetForm() {
    submission.reset()
    nameError.value = ''
    saveError.value = ''
    editorOwner = identity.value
    editingId.value = null
    Object.assign(form, {
      name: '', relationship: '', color: '#2563EB', is_default: members.value.length === 0, is_enabled: true,
    })
  }

  function openMemberManager() {
    resetForm()
    memberEditor.value = false
    showMemberModal.value = true
  }

  function addMember() {
    resetForm()
    memberEditor.value = true
    showMemberModal.value = true
  }

  function editMember(member: FamilyMember) {
    resetForm()
    editingId.value = member.id
    Object.assign(form, {
      name: member.name, relationship: member.relationship, color: member.color,
      is_default: member.is_default && member.is_enabled, is_enabled: member.is_enabled,
    })
    memberEditor.value = true
    showMemberModal.value = true
  }

  watch(() => form.is_enabled, enabled => {
    if (!enabled) form.is_default = false
  }, { flush: 'sync' })
  watch(() => form.name, () => { nameError.value = '' }, { flush: 'sync' })
  watch(showMemberModal, open => {
    if (!open) { submission.reset(); nameError.value = ''; saveError.value = '' }
  }, { flush: 'sync' })
  watch(memberToDisable, () => { disableSubmission.reset(); disableError.value = '' }, { flush: 'sync' })
  watch(identity, () => {
    resetForm()
    showMemberModal.value = false
    memberToDisable.value = null
  }, { flush: 'sync' })
  onScopeDispose(() => {
    submission.reset()
    disableSubmission.reset()
  })

  async function saveMember() {
    if (saving.value || editorOwner !== identity.value) return
    nameError.value = ''
    saveError.value = ''
    if (!form.name.trim()) {
      nameError.value = '请输入成员名称'
      return
    }
    if (form.is_default && !form.is_enabled) {
      saveError.value = '默认成员必须启用，请先启用成员或取消默认'
      toast.error('默认成员必须启用，请先启用成员或取消默认')
      return
    }
    const editing = editingId.value
    const payload = {
      name: form.name.trim(), relationship: form.relationship.trim(), color: form.color,
      ...(editing ? { is_default: form.is_default, is_enabled: form.is_enabled } : {}),
    }
    const current = submission.begin()
    if (!current) return
    try {
      await familyCommands.save(editorOwner, editing, payload, client)
      if (!current.isCurrent()) return
      toast.success(editing ? '成员已更新' : '成员已添加')
      showMemberModal.value = false
      resetForm()
    } catch (error: any) {
      if (current.isCurrent()) {
        saveError.value = error.message || '保存失败，请重试'
        toast.error(saveError.value)
      }
    } finally {
      current.finish()
    }
  }

  async function disableMember() {
    const member = memberToDisable.value
    if (!member || disablingMember.value) return
    disableError.value = ''
    const current = disableSubmission.begin()
    if (!current) return
    try {
      await familyCommands.disable(identity.value, member.id, client)
      if (!current.isCurrent()) return
      toast.success('成员已停用')
      memberToDisable.value = null
    } catch (error: any) {
      if (current.isCurrent()) {
        disableError.value = error.message || '停用失败，请重试'
        toast.error(disableError.value)
      }
    } finally {
      current.finish()
    }
  }

  return {
    form, editingId, showMemberModal, memberEditor, memberToDisable, saving, disablingMember,
    nameError, saveError, disableError,
    openMemberManager, addMember, editMember, saveMember, disableMember,
  }
}
