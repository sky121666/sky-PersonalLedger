import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { queryOptions, useQuery } from '@tanstack/vue-query'
import { ledgerQueryKey, useQueryIdentity, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { accountApi } from './api'

export const accountQueries = {
  list(identity: QueryIdentity, includeArchived = false) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'accounts', 'list', { includeArchived }),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return accountApi.getList(queryKey[4].includeArchived as boolean, sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
  detail(identity: QueryIdentity, accountId: string | null | undefined) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'accounts', 'detail', { accountId }),
      enabled: identity.userId !== null && !!accountId,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        if (!queryKey[4].accountId) throw Error('尚未选择账户')
        return accountApi.getById(queryKey[4].accountId as string, sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
}

export function useAccounts(includeArchived: MaybeRefOrGetter<boolean> = false) {
  const identity = useQueryIdentity()
  return useQuery(computed(() => accountQueries.list(identity.value, toValue(includeArchived))))
}

export function useAccount(accountId: MaybeRefOrGetter<string | null | undefined>) {
  const identity = useQueryIdentity()
  return useQuery(computed(() => accountQueries.detail(identity.value, toValue(accountId))))
}
