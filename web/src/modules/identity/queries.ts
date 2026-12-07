import { computed, ref } from 'vue'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/vue-query'
import { ledgerQueryKey, useQueryIdentity, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { profileApi } from './profileApi'
import { setupApi } from './setupApi'
import { apiTokenApi } from './tokenApi'

export const identityQueries = {
  profile(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'identity', 'profile'),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return profileApi.get(sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
  tokens(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'identity', 'tokens'),
      enabled: identity.userId !== null,
      queryFn: async ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        const value = await apiTokenApi.list(sessionRequestOptions(queryKey[1], signal))
        return { list: value.list.map(item => ({
          id: item.id, name: item.name, token_prefix: item.token_prefix, scopes: item.scopes,
          last_used_at: item.last_used_at, expires_at: item.expires_at, created_at: item.created_at,
        })) }
      },
    })
  },
  setup(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'identity', 'setup'),
      staleTime: 0,
      gcTime: 0,
      queryFn: ({ queryKey, signal }) => setupApi.getStatus(sessionRequestOptions(queryKey[1], signal)),
    })
  },
}

export function useIdentityReads() {
  const identity = useQueryIdentity()
  const client = useQueryClient()
  const profileActive = ref(false)
  const profileState = useQuery(computed(() => ({
    ...identityQueries.profile(identity.value),
    enabled: profileActive.value && identity.value.userId !== null,
  })))
  const tokensActive = ref(false)
  const tokenState = useQuery(computed(() => ({
    ...identityQueries.tokens(identity.value),
    enabled: tokensActive.value && identity.value.userId !== null,
  })))
  return {
    identity,
    profileState,
    tokenState,
    enableProfileSubscription: () => { profileActive.value = true },
    profile: () => client.fetchQuery({ ...identityQueries.profile(identity.value), staleTime: 0 }),
    tokens: () => {
      const options = identityQueries.tokens(identity.value)
      void client.cancelQueries({ queryKey: options.queryKey })
      tokensActive.value = true
      return client.fetchQuery({ ...options, staleTime: 0 })
    },
    setup: () => client.fetchQuery(identityQueries.setup(identity.value)),
  }
}
