import { computed } from 'vue'
import { queryOptions, useQuery } from '@tanstack/vue-query'
import { ledgerQueryKey, useQueryIdentity, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { inventoryApi, type Inventory } from './api'
import { mergeInventory } from './cache'

export const inventoryQueries = {
  current(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'inventory', 'current'),
      enabled: identity.userId !== null,
      structuralSharing: (previous, incoming) => mergeInventory(previous as Inventory | undefined, incoming as Inventory),
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return inventoryApi.list(sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
}

export function useInventoryData() {
  const identity = useQueryIdentity()
  const query = useQuery(computed(() => inventoryQueries.current(identity.value)))
  const empty: Inventory = { items: [], categories: [] }
  const data = computed(() => query.data.value ?? empty)
  return {
    data,
    initialLoading: computed(() => query.isPending.value),
    loading: computed(() => query.isPending.value || query.isFetching.value),
    error: computed(() => query.error.value instanceof Error ? query.error.value.message : query.isError.value ? '读取物品失败，请重试' : ''),
    reload: () => query.refetch({ throwOnError: true }),
  }
}
