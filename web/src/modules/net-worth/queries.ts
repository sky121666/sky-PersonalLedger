import { queryOptions } from '@tanstack/vue-query'
import { ledgerQueryKey, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { netWorthApi } from './api'

export const netWorthKeys = {
  current: (identity: QueryIdentity) => ledgerQueryKey(identity, 'netWorth', 'current'),
}

export const netWorthQueries = {
  current: (identity: QueryIdentity) => queryOptions({
    queryKey: netWorthKeys.current(identity),
    enabled: identity.userId !== null,
    queryFn: ({ signal }) => netWorthApi.current(sessionRequestOptions(identity, signal)),
  }),
}
