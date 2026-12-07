import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { queryOptions, useQuery } from '@tanstack/vue-query'
import { ledgerQueryKey, useQueryIdentity, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { budgetApi } from './api'

export const budgetQueries = {
  list(identity: QueryIdentity, month?: string) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'budgets', 'list', { month }),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return budgetApi.getList(queryKey[4].month as string | undefined, sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
  summary(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'budgets', 'summary'),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return budgetApi.getSummary(sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
}

export function useBudgetList(month: MaybeRefOrGetter<string | undefined>) {
  const identity = useQueryIdentity()
  return useQuery(computed(() => budgetQueries.list(identity.value, toValue(month))))
}
