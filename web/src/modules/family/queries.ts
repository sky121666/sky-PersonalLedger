import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { queryOptions, useQuery } from '@tanstack/vue-query'
import { ledgerQueryKey, useQueryIdentity, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { familyApi } from './api'

export const familyQueries = {
  members(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'family', 'members'),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return familyApi.listMembers(sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
  summary(identity: QueryIdentity, month?: string) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'family', 'summary', { month }),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return familyApi.getSummary(queryKey[4].month as string | undefined, sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
  statistics(identity: QueryIdentity, month: string) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'family', 'statistics', { month }),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return familyApi.getStatistics(queryKey[4].month as string, sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
}

export function useFamilyMembers() {
  const identity = useQueryIdentity()
  return useQuery(computed(() => familyQueries.members(identity.value)))
}

export function useFamilyData(month: MaybeRefOrGetter<string>) {
  const identity = useQueryIdentity()
  const memberQuery = useFamilyMembers()
  const summaryQuery = useQuery(computed(() => familyQueries.summary(identity.value, toValue(month))))
  const statisticsQuery = useQuery(computed(() => familyQueries.statistics(identity.value, toValue(month))))
  const members = computed(() => memberQuery.data.value ?? [])
  const summary = computed(() => summaryQuery.data.value ?? null)
  const statistics = computed(() => statisticsQuery.data.value ?? null)
  const membersLoadFailed = memberQuery.isError
  const membersLoading = computed(() => memberQuery.isPending.value || memberQuery.isFetching.value)
  const loading = computed(() => [memberQuery, summaryQuery, statisticsQuery].some(query => query.isPending.value || query.isFetching.value))
  const loadError = computed(() => {
    const error = [memberQuery, summaryQuery, statisticsQuery].find(query => query.isError.value)?.error.value
    return error?.message || ''
  })
  async function loadData() {
    await Promise.all([memberQuery.refetch(), summaryQuery.refetch(), statisticsQuery.refetch()])
  }
  return { members, summary, statistics, membersLoadFailed, membersLoading, loading, loadError, loadData }
}
