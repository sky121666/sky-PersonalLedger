import type { Pinia } from 'pinia'
import type { Router } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { bindSessionPort } from '@/platform/session/port'
import { useWorkspacePreferencesStore } from './workspace/workspacePreferences'

export function connectApplicationSession(pinia: Pinia, router: Router) {
  const auth = useAuthStore(pinia)
  const workspace = useWorkspacePreferencesStore(pinia)
  bindSessionPort({
    get accessToken() { return auth.accessToken },
    get sessionGeneration() { return auth.sessionGeneration },
    get userId() { return workspace.owner },
    refresh: (silent, onExpired) => auth.refresh(silent, onExpired),
    clearSession: () => auth.clearSession(),
    onExpired: () => { void router.replace('/login?reason=expired') },
  })
}
