import type { App } from 'vue'
import { watch } from 'vue'
import type { Pinia } from 'pinia'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { useAuthStore } from '@/stores/auth'
import { ledgerQueryClient } from '@/platform/query'

export function installApplicationQueries(app: App, pinia: Pinia) {
  app.use(VueQueryPlugin, { queryClient: ledgerQueryClient })
  const auth = useAuthStore(pinia)
  const stop = watch(() => auth.sessionGeneration, () => {
    void ledgerQueryClient.cancelQueries()
    ledgerQueryClient.clear()
  }, { flush: 'sync' })
  app.onUnmount(stop)
}
