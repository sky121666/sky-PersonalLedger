import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { queryOptions, useQuery } from '@tanstack/vue-query'
import { ledgerQueryKey, useQueryIdentity, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { categoryApi, type Category } from './categoryApi'
import { tagApi } from './tagApi'

export const classificationQueries = {
  categories(identity: QueryIdentity, type?: Category['type']) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'categories', 'list', { type }),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return categoryApi.getList(queryKey[4].type as Category['type'] | undefined, sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
  tags(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'tags', 'list'),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return tagApi.list(sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
}

export function useCategories(type: MaybeRefOrGetter<Category['type'] | undefined> = undefined) {
  const identity = useQueryIdentity()
  return useQuery(computed(() => classificationQueries.categories(identity.value, toValue(type))))
}

export function useTags() {
  const identity = useQueryIdentity()
  return useQuery(computed(() => classificationQueries.tags(identity.value)))
}
