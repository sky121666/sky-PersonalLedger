import { createApp, onScopeDispose, type EffectScope } from 'vue'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { createLedgerQueryClient } from '@/platform/query'
import { bindSessionPort } from '@/platform/session/port'

export function withBudgetQuery<T>(scope: EffectScope, action: () => T) {
  bindSessionPort({
    accessToken: 'fixture', userId: 7, sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
  const client = createLedgerQueryClient()
  const app = createApp({})
  app.use(VueQueryPlugin, { queryClient: client })
  const state = app.runWithContext(() => scope.run(() => {
    onScopeDispose(() => { client.clear(); client.unmount() })
    return action()
  }))!
  return { state, client }
}
