import { computed } from 'vue'
import { getSessionPort } from '@/platform/session/port'
import type { QueryIdentity } from './keys'

export function currentQueryIdentity(): QueryIdentity {
  const session = getSessionPort()
  return {
    origin: typeof location === 'undefined' ? 'http://ledger.invalid' : location.origin,
    apiBase: '/api/v1',
    userId: session.userId ?? null,
    sessionGeneration: session.sessionGeneration,
  }
}

export function useQueryIdentity() {
  return computed(currentQueryIdentity)
}
