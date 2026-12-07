import { useAuthStore } from '@/stores/auth'
import router from '@/router'
import { bindSessionPort } from '@/platform/session/port'

export function connectTestSession() {
  bindSessionPort({
    get accessToken() { return useAuthStore().accessToken },
    get sessionGeneration() { return useAuthStore().sessionGeneration },
    refresh: (silent, onExpired) => useAuthStore().refresh(silent, onExpired),
    clearSession: () => useAuthStore().clearSession(),
    onExpired: () => { void router.replace('/login?reason=expired') },
  })
}
