import { computed, ref, watch, onScopeDispose } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import { useQueryIdentity, type QueryIdentity } from '@/platform/query'
import type { TransactionDetail } from '@/modules/transactions/api'
import { toast } from '@/composables/useToast'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import { transactionQueries, requireTransactionOwner } from './queries'
import { transactionCommands } from './commands'

export function useTransactionDelete() {
  const identity = useQueryIdentity()
  const client = useQueryClient()
  let confirmedIdentity: QueryIdentity | null = null
  let generation = 0
  const deletingId = ref<string | null>(null)
  const deleteSnapshots = ref<TransactionDetail[]>([])
  const showDeleteModal = ref(false)
  const deleting = ref(false)
  const preparingDelete = ref(false)
  const deleteError = ref('')
  const deleteNeedsReview = ref(false)
  const deleteBusy = computed(() => deleting.value || preparingDelete.value)
  const canDelete = computed(() => !deleteBusy.value && !deleteNeedsReview.value
    && deletingId.value !== null && deleteSnapshots.value.length === 1
    && confirmedIdentity !== null && JSON.stringify(confirmedIdentity) === JSON.stringify(identity.value))
  watch(identity, () => {
    generation++
    confirmedIdentity = null
    deletingId.value = null
    deleteSnapshots.value = []
    preparingDelete.value = false
    deleting.value = false
    showDeleteModal.value = false
  }, { flush: 'sync' })
  onScopeDispose(() => { generation++ })

  async function refreshDeleteConfirmation() {
    if (deleteBusy.value || !deletingId.value) return
    const id = deletingId.value
    const current = ++generation
    const owner = { ...identity.value }
    preparingDelete.value = true
    deleteSnapshots.value = []
    deleteError.value = ''
    deleteNeedsReview.value = false
    confirmedIdentity = null
    try {
      requireTransactionOwner(owner)
      const detail = await client.fetchQuery({ ...transactionQueries.detail(owner, id), staleTime: 0 })
      if (current !== generation) return
      if (detail.id !== id || typeof detail.edit_version !== 'string' || !detail.edit_version.trim()) {
        throw new Error('缺少交易确认版本，请重新读取；若仍无法读取，请升级客户端和服务端。')
      }
      deleteSnapshots.value = [{ ...detail }]
      confirmedIdentity = owner
    } catch (error) {
      if (current !== generation) return
      deleteError.value = (error as Error).message || '读取交易失败，请重试后核对。'
    } finally {
      if (current === generation) preparingDelete.value = false
    }
  }

  async function confirmDelete(id: string) {
    if (deleteBusy.value || !id) return
    deletingId.value = id
    showDeleteModal.value = true
    await refreshDeleteConfirmation()
  }

  function closeDelete() {
    if (deleteBusy.value) return
    showDeleteModal.value = false
    deletingId.value = null
    deleteSnapshots.value = []
    deleteError.value = ''
    deleteNeedsReview.value = false
    confirmedIdentity = null
  }

  async function handleDelete() {
    if (!canDelete.value) return
    deleting.value = true
    deleteError.value = ''
    const confirmed = deleteSnapshots.value[0]!
    const owner = confirmedIdentity!
    const current = generation
    try {
      await transactionCommands.delete(owner, confirmed)
    } catch (error) {
      if (current !== generation) return
      const failure = error as Error & { code?: number; status?: number }
      deleteNeedsReview.value = !(error instanceof SessionUnavailableError)
        && (failure.code === 40914 || failure.code === 42801 || failure.status === 404)
      deleteError.value = deleteNeedsReview.value
        ? `${failure.message || '交易状态已变化，本次未删除。'} 请刷新并核对后重新确认，当前选择已保留。`
        : failure.message || '删除失败，当前选择已保留，请重试。'
      toast.error(deleteError.value)
      return
    } finally {
      if (current === generation) deleting.value = false
    }
    if (current !== generation) return
    closeDelete()
    toast.success('删除成功')
  }

  return {
    deleteSnapshots, showDeleteModal, deletingId, deleting, preparingDelete, deleteError, deleteBusy, canDelete,
    confirmDelete, refreshDeleteConfirmation, closeDelete, handleDelete,
  }
}
