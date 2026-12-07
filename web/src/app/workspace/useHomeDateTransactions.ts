import { computed, nextTick, toValue, type MaybeRefOrGetter } from 'vue'
import { useInfiniteQuery, useQueryClient, type QueryFunctionContext, type InfiniteData } from '@tanstack/vue-query'
import { transactionQueries, type TransactionListResponse } from '@/modules/transactions'
import { useQueryIdentity } from '@/platform/query'

type DateQueryKey = readonly [...ReturnType<typeof transactionQueries.list>['queryKey'], 'pages']

export function useHomeDateTransactions(date: MaybeRefOrGetter<string>, enabled: MaybeRefOrGetter<boolean>) {
  const identity = useQueryIdentity()
  const client = useQueryClient()
  const options = computed(() => {
    const first = transactionQueries.list(identity.value, { start_date: toValue(date), end_date: toValue(date), page_size: 100 })
    return {
      ...first,
      queryKey: [...first.queryKey, 'pages'] as const,
      enabled: first.enabled && toValue(enabled),
      initialPageParam: 1,
      queryFn: (context: QueryFunctionContext<DateQueryKey, number>) => {
        const page = transactionQueries.list(context.queryKey[1], { ...context.queryKey[4], page: context.pageParam })
        return page.queryFn!({ ...context, queryKey: page.queryKey })
      },
      getNextPageParam: (last: TransactionListResponse, pages: TransactionListResponse[]) => {
        const count = pages.reduce((total, page) => total + page.list.length, 0)
        return last.list.length && count < (last.total ?? count + (last.list.length === 100 ? 1 : 0)) ? pages.length + 1 : undefined
      },
    }
  })
  const query = useInfiniteQuery(options)
  const current = computed(() => {
    void query.data.value
    void query.error.value
    void query.isFetching.value
    return client.getQueryState<InfiniteData<TransactionListResponse>>(options.value.queryKey)
  })
  const transactions = computed(() => identity.value.userId === null ? [] : [...new Map(
    (current.value?.data?.pages ?? []).flatMap(page => page.list).map(transaction => [transaction.id, transaction]),
  ).values()].sort((first, second) => new Date(second.transaction_date).getTime() - new Date(first.transaction_date).getTime()))
  const total = computed(() => identity.value.userId === null ? 0 : current.value?.data?.pages[0]?.total ?? transactions.value.length)
  const loading = query.isFetching
  const failed = computed(() => current.value?.status === 'error')

  async function load(requestedDate = toValue(date), page = 1): Promise<'success' | 'failed' | 'stale'> {
    const owner = JSON.stringify(identity.value)
    if (requestedDate !== toValue(date)) return 'stale'
    if (identity.value.userId === null) return 'failed'
    await nextTick()
    if (requestedDate !== toValue(date) || owner !== JSON.stringify(identity.value)) return 'stale'
    const result = page > 1 ? await query.fetchNextPage({ cancelRefetch: false }) : await query.refetch({ cancelRefetch: false })
    if (requestedDate !== toValue(date) || owner !== JSON.stringify(identity.value)) return 'stale'
    return result.isError ? 'failed' : 'success'
  }

  function loadMore() {
    if (query.isFetching.value || !query.hasNextPage.value) return
    return load(toValue(date), (query.data.value?.pages.length ?? 0) + 1)
  }

  function retry() {
    return load(toValue(date), query.isFetchNextPageError.value ? (query.data.value?.pages.length ?? 0) + 1 : 1)
  }

  return { transactions, total, loading, failed, load, loadMore, retry, hasMore: query.hasNextPage }
}
