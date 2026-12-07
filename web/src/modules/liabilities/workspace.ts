import { ref, computed, onBeforeUnmount, watch, nextTick } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { accountQueries } from '@/modules/accounts'
import { useQueryIdentity } from '@/platform/query'
import type { DebtCommand, DebtOperation, DebtOperationQuery } from './debtApi'
import { liabilityQueries, supportsDebtCommands } from './queries'
import { debtCommands } from './commands'
import { createDebtJournal, isDebtWriteRejection, type PendingDebtWrite } from './debtWriteJournal'
import { createRequestGeneration } from '@/utils/requestGeneration'
import { toast } from '@/composables/useToast'

export function useDebtWorkspace() {
  const identity = useQueryIdentity()
  const client = useQueryClient()
  const scope = ref<{ accountId: string; query: DebtOperationQuery }>({ accountId: '', query: {} })
  const configured = ref(false)
  const options = computed(() => ({
    ...liabilityQueries.workspace(identity.value, scope.value.accountId, scope.value.query),
    enabled: configured.value && identity.value.userId !== null,
  }))
  const data = useQuery(options)
  const snapshot = computed(() => {
    void data.data.value
    return identity.value.userId === null ? undefined : client.getQueryData(options.value.queryKey)
  })
  const capabilities = computed(() => snapshot.value?.capabilities ?? null)
  const supported = computed(() => supportsDebtCommands(capabilities.value))
  const accountOptions = computed(() => ({
    ...accountQueries.list(identity.value, true),
    enabled: configured.value && identity.value.userId !== null && supported.value,
  }))
  const accountRead = useQuery(accountOptions)
  const accounts = computed(() => {
    void accountRead.data.value
    return !supported.value || identity.value.userId === null ? [] : client.getQueryData(accountOptions.value.queryKey)?.list ?? []
  })
  const plans = computed(() => snapshot.value?.plans ?? [])
  const operations = ref<DebtOperation[]>([])
  const hasMoreOperations = ref(false)
  const historyLoading = ref(false)
  const historyError = ref('')
  let historyScope: { accountId: string; query: DebtOperationQuery } = { accountId: '', query: {} }
  const loading = computed(() => data.isFetching.value || (accountOptions.value.enabled && accountRead.isFetching.value))
  const hasLoaded = computed(() => snapshot.value !== undefined)
  const loadError = computed(() => data.error.value?.message ?? (supported.value ? accountRead.error.value?.message : '') ?? '')
  const userId = computed(() => identity.value.userId ?? 0)
  const pending = ref<PendingDebtWrite | null>(null)
  const journalError = ref('')
  const saving = ref(false)
  const writeError = ref('')
  const selectedOperation = ref('')
  const detailOptions = computed(() => liabilityQueries.operation(identity.value, selectedOperation.value))
  const detailRead = useQuery(detailOptions)
  const detail = computed(() => {
    void detailRead.data.value; void detailRead.error.value; void detailRead.isFetching.value
    if (!selectedOperation.value || identity.value.userId === null) return null
    const state = client.getQueryState(detailOptions.value.queryKey)
    return state?.status === 'success' && state.fetchStatus === 'idle' ? client.getQueryData(detailOptions.value.queryKey) ?? null : null
  })
  const detailLoading = computed(() => !!selectedOperation.value && detailRead.isFetching.value)
  const detailError = computed(() => {
    void detailRead.error.value
    return selectedOperation.value ? client.getQueryState(detailOptions.value.queryKey)?.error?.message ?? '' : ''
  })
  const requests = createRequestGeneration()
  let alive = true
  const canWrite = computed(() => supported.value && hasLoaded.value && !loading.value && !loadError.value &&
    accountRead.data.value !== undefined && userId.value > 0 && !saving.value && !pending.value && !journalError.value)

  watch(identity, () => { selectedOperation.value = '' }, { flush: 'sync' })
  watch([snapshot, userId], ([current]) => {
    operations.value = current?.operations ?? []
    hasMoreOperations.value = current?.capabilities?.operation_history === true && operations.value.length === 100
    pending.value = null
    journalError.value = ''
    if (userId.value > 0) {
      try { pending.value = createDebtJournal(userId.value).read() }
      catch (error) { journalError.value = (error as Error).message }
    }
  }, { immediate: true })

  async function loadData(accountId = '', query: DebtOperationQuery = {}) {
    const sameScope = historyScope.accountId === accountId && JSON.stringify(historyScope.query) === JSON.stringify(query)
    const retrying = !!data.error.value || (supported.value && !!accountRead.error.value)
    requests.begin()
    historyLoading.value = false
    historyError.value = ''
    historyScope = { accountId, query: { ...query } }
    scope.value = historyScope
    const initial = !configured.value
    configured.value = true
    await nextTick()
    if (initial || !sameScope || !retrying || data.error.value) await data.refetch({ cancelRefetch: false })
    await nextTick()
    if (accountOptions.value.enabled && (initial || !sameScope || !retrying || accountRead.error.value || accountRead.data.value === undefined)) {
      await Promise.allSettled([client.fetchQuery({
        ...accountOptions.value,
        ...(accountRead.error.value ? { staleTime: 0 } : {}),
      })])
    }
  }

  async function loadMoreOperations() {
    if (!hasMoreOperations.value || loading.value || historyLoading.value) return
    const before = operations.value[operations.value.length - 1]?.id
    if (!before) return
    const generation = requests.begin()
    historyLoading.value = true
    historyError.value = ''
    try {
      const page = await client.fetchQuery(liabilityQueries.operations(identity.value, historyScope.accountId, { ...historyScope.query, before }))
      if (!requests.isLatest(generation) || !alive) return
      const seen = new Set(operations.value.map(operation => operation.id))
      operations.value = [...operations.value, ...page.filter(operation => !seen.has(operation.id))]
      hasMoreOperations.value = page.length === 100
    } catch (error) {
      if (requests.isLatest(generation) && alive) historyError.value = (error as Error).message || '更早凭证加载失败，请重试'
    } finally {
      if (requests.isLatest(generation) && alive) historyLoading.value = false
    }
  }

  async function openOperation(id: string) {
    selectedOperation.value = id
    await nextTick()
    if (selectedOperation.value === id && identity.value.userId !== null) await detailRead.refetch({ cancelRefetch: false })
  }

  function closeOperation() {
    selectedOperation.value = ''
  }

  async function execute(command?: DebtCommand) {
    if (saving.value || !supported.value || !userId.value || journalError.value) return false
    if (command && !canWrite.value) return false
    saving.value = true
    writeError.value = ''
    const id = userId.value
    let attempted: PendingDebtWrite | null = null
    try {
      const journal = createDebtJournal(id)
      const record = command ? journal.stage(command) : journal.read()
      if (!record) throw Error('没有待确认操作')
      attempted = journal.attempt(record)
      if (alive) pending.value = attempted
      await debtCommands.send(attempted, id)
      const cleared = journal.clear(attempted)
      if (alive && userId.value === id) {
        pending.value = journal.read()
        if (!cleared) throw Error('另一轮结果确认仍在进行，请继续确认上次操作')
        toast.success('操作已确认')
      }
      return cleared
    } catch (error) {
      // A refusal of a later confirmation cannot prove that the first
      // attempt did not commit. Only a definite first-attempt rejection clears it.
      if (attempted?.attempt === 1 && isDebtWriteRejection(error)) {
        try { createDebtJournal(id).clear(attempted) }
        catch (storageError) { if (alive) journalError.value = (storageError as Error).message }
      }
      if (alive && userId.value === id) {
        try { pending.value = createDebtJournal(id).read() }
        catch (storageError) { journalError.value = (storageError as Error).message }
        writeError.value = (error as Error).message || '操作结果尚未确认'
      }
      return false
    } finally {
      if (alive) saving.value = false
    }
  }

  onBeforeUnmount(() => {
    alive = false
    requests.begin()
  })
  return { capabilities, accounts, plans, operations, hasMoreOperations, historyLoading, historyError, loading, hasLoaded, loadError, pending, journalError,
    saving, writeError, detail, detailLoading, detailError, supported, canWrite, userId,
    loadData, loadMoreOperations, openOperation, closeOperation, execute }
}
