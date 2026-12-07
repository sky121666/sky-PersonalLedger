import { computed, isRef } from 'vue'
import * as vueQuery from '@tanstack/vue-query'
import * as queryPlatform from '@/platform/query'
import { vi } from 'vitest'

function hostValue(value: unknown): unknown {
  if (isRef(value)) return hostValue(value.value)
  if (Array.isArray(value)) return Array.from(value, hostValue)
  if (value && Object.prototype.toString.call(value) === '[object Object]') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, hostValue(item)]))
  }
  return value
}

export function queryHarness() {
  const client = queryPlatform.createLedgerQueryClient()
  const identity = { origin: 'http://ledger.invalid', apiBase: '/api/v1', userId: 7, sessionGeneration: 1 }
  const notifyLedgerMutation = vi.fn((change: queryPlatform.LedgerChange = { kind: 'all' }) => {
    return queryPlatform.invalidateLedgerChange(client, identity, change)
  })
  return {
    client, identity, notifyLedgerMutation,
    mocks: {
      '@tanstack/vue-query': {
        ...vueQuery,
        useQuery: (options: Parameters<typeof vueQuery.useQuery>[0]) =>
          vueQuery.useQuery(computed(() => hostValue(options)) as typeof options, client),
        useInfiniteQuery: (options: Parameters<typeof vueQuery.useInfiniteQuery>[0]) =>
          vueQuery.useInfiniteQuery(computed(() => hostValue(options)) as typeof options, client),
        useQueryClient: () => client,
      },
      '@/platform/query': { ...queryPlatform, useQueryIdentity: () => computed(() => identity), currentQueryIdentity: () => ({ ...identity }), publishLedgerChange: notifyLedgerMutation },
    },
    dispose: () => client.clear(),
  }
}
