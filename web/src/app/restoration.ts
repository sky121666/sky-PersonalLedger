import { ref } from 'vue'
import type { App } from 'vue'
import type { Pinia } from 'pinia'
import { useAuthStore } from '@/stores/auth'
import { useWorkspacePreferencesStore } from './workspace/workspacePreferences'
import { listenLedgerRestorations } from '@/platform/session/restoration'
import { ledgerQueryClient } from '@/platform/query'

export const ledgerViewGeneration = ref(0)
export const restorationDialogOpen = ref(false)

export function installRestorationCoordination(app: App, pinia: Pinia) {
  const auth = useAuthStore(pinia)
  const workspace = useWorkspacePreferencesStore(pinia)
  const stop = listenLedgerRestorations(notice => {
    if (workspace.owner === null || notice.owner !== `/api/v1:${workspace.owner}`) return
    auth.invalidateLedgerContext()
    workspace.invalidateOwner()
    void ledgerQueryClient.cancelQueries()
    ledgerQueryClient.clear()
    ledgerViewGeneration.value += 1
    restorationDialogOpen.value = true
  })
  app.onUnmount(stop)
}
