import { queryOptions } from '@tanstack/vue-query'
import { ledgerQueryKey, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { reportApi, statisticsApi } from './api'

export const statisticsQueries = {
  overview(identity: QueryIdentity, month?: string) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'statistics', 'overview', { month }),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return statisticsApi.getOverview(queryKey[4].month as string | undefined, sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
  categories(identity: QueryIdentity, month: string, type: 'expense' | 'income') {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'statistics', 'categories', { month, type }),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return statisticsApi.getCategoryStats(queryKey[4].month as string, queryKey[4].type as string, sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
  trend(identity: QueryIdentity, month: string) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'statistics', 'trend', { month }),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return statisticsApi.getTrend(queryKey[4].month as string, sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
  assetTrend(identity: QueryIdentity, months = 12) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'statistics', 'assetTrend', { months }),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return statisticsApi.getAssetTrend(queryKey[4].months as number, sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
}

export const reportQueries = {
  years(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'reports', 'years'),
      enabled: identity.userId !== null,
      queryFn: async ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return reportApi.years(sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
  year(identity: QueryIdentity, year: number) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'reports', 'year', { year }),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return reportApi.year(queryKey[4].year as number, sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
}
