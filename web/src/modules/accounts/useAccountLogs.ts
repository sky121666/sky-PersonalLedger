import { computed, type Ref } from 'vue'
import { infiniteQueryOptions, useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/vue-query'
import { ledgerQueryKey, useQueryIdentity, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { accountLogApi, type AccountLogListResponse } from './logApi'

export const accountLogQueries = {
  list(identity: QueryIdentity, accountId: string | undefined | null, pageSize = 20) {
    return infiniteQueryOptions<AccountLogListResponse, Error, InfiniteData<AccountLogListResponse, number>,
      ReturnType<typeof ledgerQueryKey>, number>({
      queryKey: ledgerQueryKey(identity, 'accountLogs', 'list', { accountId, pageSize }),
      enabled: identity.userId !== null && accountId !== null,
      initialPageParam: 1,
      queryFn: ({ queryKey, pageParam, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        if (queryKey[4].accountId === null) throw Error('尚未选择账户')
        const accountId = queryKey[4].accountId as string | undefined
        const params = { page: pageParam, page_size: queryKey[4].pageSize as number }
        const config = sessionRequestOptions(queryKey[1], signal)
        return accountId ? accountLogApi.getByAccountId(accountId, params, config) : accountLogApi.getAll(params, config)
      },
      getNextPageParam: (last: AccountLogListResponse, pages: AccountLogListResponse[], lastPage: number) =>
        pages.reduce((count, page) => count + (page.list?.length ?? 0), 0) < last.total ? lastPage + 1 : undefined,
    })
  },
}

export function useAccountLogs(scope: Ref<string | undefined | null>, pageSize = 20) {
  const identity = useQueryIdentity()
  const client = useQueryClient()
  const enabled = computed(() => identity.value.userId !== null && scope.value !== null)
  const options = computed(() => accountLogQueries.list(identity.value, scope.value, pageSize))
  const query = useInfiniteQuery<AccountLogListResponse, Error, InfiniteData<AccountLogListResponse, number>,
    ReturnType<typeof ledgerQueryKey>, number>(options)
  const logs = computed(() => enabled.value ? query.data.value?.pages.flatMap(page => page.list || []) ?? [] : [])
  const total = computed(() => {
    const pages = query.data.value?.pages
    return enabled.value && pages?.length ? pages[pages.length - 1]!.total : 0
  })
  const page = computed(() => {
    const pageParams = query.data.value?.pageParams
    return pageParams?.length ? pageParams[pageParams.length - 1]! : 1
  })
  const failedPage = computed(() => query.isFetchNextPageError.value ? page.value + 1 : 1)
  async function reload() {
    if (!enabled.value || query.isFetching.value) return
    try {
      await client.fetchInfiniteQuery({ ...options.value, pages: 1, staleTime: 0 })
    } catch {
      return
    }
  }
  async function more() {
    if (enabled.value && !query.isFetching.value && query.hasNextPage.value) await query.fetchNextPage()
  }
  return {
    logs, total, page, failedPage,
    loading: computed(() => scope.value !== null && (identity.value.userId === null || query.isFetching.value)),
    loaded: computed(() => enabled.value && query.data.value !== undefined),
    failed: computed(() => enabled.value && query.isError.value),
    hasMore: computed(() => enabled.value && !!query.hasNextPage.value),
    reload, more,
    retry: () => query.isFetchNextPageError.value ? more() : reload(),
  }
}
