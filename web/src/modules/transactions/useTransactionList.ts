import { computed, shallowRef, watch, type ComputedRef } from 'vue'
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/vue-query'
import { ledgerQueryKey, useQueryIdentity } from '@/platform/query'
import { buildTransactionListParams, type TransactionListFilters } from './transactionListParams'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import { transactionApi, type TransactionListResponse } from '@/modules/transactions/api'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { requireTransactionOwner } from './identity'

export function useTransactionList(
  filters: ComputedRef<TransactionListFilters>,
  parsed: ComputedRef<{ error: string }>,
  cancelPendingSearch: () => void,
  searching: ComputedRef<boolean> = computed(() => false),
) {
  const identity = useQueryIdentity()
  const client = useQueryClient()
  const ownerKey = computed(() => JSON.stringify(identity.value))
  const currentQueryKey = computed(() => parsed.value.error || JSON.stringify(buildTransactionListParams(1, 20, filters.value)))
  const lastSuccess = shallowRef<{
    owner: string
    key: string
    data: InfiniteData<TransactionListResponse>
  }>()
  const options = computed(() => ({
    queryKey: ledgerQueryKey(identity.value, 'transactions', 'infinite', {
      ...buildTransactionListParams(1, 20, filters.value),
    }),
    enabled: identity.value.userId !== null && !parsed.value.error && !searching.value,
    initialPageParam: 1,
    queryFn: ({ queryKey, pageParam, signal }: {
      queryKey: ReturnType<typeof ledgerQueryKey>
      pageParam: number
      signal: AbortSignal
    }) => transactionApi.getList({ ...queryKey[4], page: pageParam }, sessionRequestOptions(requireTransactionOwner(queryKey[1]), signal)),
    getNextPageParam: (last: TransactionListResponse, pages: TransactionListResponse[]) =>
      pages.reduce((count, page) => count + page.list.length, 0) < last.total ? pages.length + 1 : undefined,
  }))
  const query = useInfiniteQuery(options)
  const activeData = computed(() => {
    void query.data.value
    return client.getQueryData<InfiniteData<TransactionListResponse>>(options.value.queryKey)
  })
  watch(activeData, data => {
    if (data && !parsed.value.error && identity.value.userId !== null) {
      lastSuccess.value = { owner: ownerKey.value, key: currentQueryKey.value, data }
    }
  }, { immediate: true, flush: 'sync' })
  watch(ownerKey, () => { lastSuccess.value = undefined }, { flush: 'sync' })
  const result = computed(() => {
    if (parsed.value.error || identity.value.userId === null) return undefined
    if (activeData.value) return { key: currentQueryKey.value, data: activeData.value }
    return lastSuccess.value?.owner === ownerKey.value ? lastSuccess.value : undefined
  })
  const transactions = computed(() => result.value?.data.pages.flatMap(page => page.list) || [])
  const summary = computed(() => result.value?.data.pages[0]?.summary)
  const total = computed(() => {
    const pages = result.value?.data.pages
    return pages?.[pages.length - 1]?.total || 0
  })
  const hasLoaded = computed(() => !!result.value)
  const loadedQueryKey = computed(() => result.value?.key || '')
  const loading = computed(() => searching.value || query.isFetching.value)
  const loadError = computed(() => {
    if (parsed.value.error) return ''
    if (identity.value.userId === null) return '当前用户尚未确认，请稍后重新加载交易。'
    if (!query.isError.value || query.isFetchNextPageError.value) return ''
    const failure = query.error.value as Error & { status?: number }
    return failure instanceof SessionUnavailableError || failure?.status === 422
      ? failure.message : '交易加载失败，请检查网络后重试。'
  })
  const loadMoreError = computed(() => query.isFetchNextPageError.value ? '更多交易加载失败，已加载的记录仍然保留。' : '')
  const hasMore = computed(() => query.hasNextPage.value)
  const canLoadMore = computed(() => hasLoaded.value && !loadError.value && !searching.value && loadedQueryKey.value === currentQueryKey.value)

  async function loadTransactions() {
    cancelPendingSearch()
    if (parsed.value.error || identity.value.userId === null || searching.value) return
    await query.refetch()
  }

  async function loadMore() {
    if (!canLoadMore.value || !hasMore.value || loading.value) return
    await query.fetchNextPage()
  }
  function invalidate() {
    void client.cancelQueries({ queryKey: options.value.queryKey, exact: true })
  }

  return {
    summary, transactions, loading, loadError, loadMoreError, hasLoaded, loadedQueryKey, total, hasMore,
    currentQueryKey, canLoadMore, loadTransactions, loadMore, invalidate,
  }
}
