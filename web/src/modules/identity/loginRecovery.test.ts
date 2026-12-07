import { describe, expect, it, vi } from 'vitest'
import { componentScript, deferred } from '@/test/componentScript'

function recoveryView(target: unknown = '/statistics?month=2026-09') {
  const response = deferred<void>()
  const auth = { sessionGeneration: 4, isLoggedIn: false, initialized: true, sessionUnavailable: true, checkAuth: () => response.promise }
  const router = { replace: vi.fn(), resolve: () => ({ matched: [{ meta: { requiresAuth: true } }] }) }
  const view = componentScript('modules/identity/pages/LoginPage.vue', ['retryConnection'], {
    '@/stores/auth': { useAuthStore: () => auth },
    'vue-router': { useRoute: () => ({ query: { retry: target } }), useRouter: () => router },
    '@/composables/useToast': { toast: { warning: vi.fn(), error: vi.fn() } },
  })
  return { ...view, auth, router, response }
}

describe('login recovery navigation identity', () => {
  it('still opens setup when a retry confirms an uninitialized server', async () => {
    const view = recoveryView()
    const retry = view.entry.retryConnection()
    view.auth.initialized = false
    view.auth.sessionGeneration++
    view.response.resolve()
    await retry
    expect(view.router.replace).toHaveBeenCalledWith('/setup')
    view.unmount()
  })

  it.each(['https://example.invalid', '//example.invalid', '/\\example.invalid', ['/statistics', '//example.invalid']].map(target => ({ target })))('does not follow an external or ambiguous recovery destination ($target)', async ({ target }) => {
    const view = recoveryView(target)
    const retry = view.entry.retryConnection()
    view.auth.isLoggedIn = true
    view.response.resolve()
    await retry
    expect(view.router.replace).toHaveBeenCalledWith('/')
    view.unmount()
  })

  it('does not navigate an independent new login after an older recovery finishes', async () => {
    const view = recoveryView()
    const retry = view.entry.retryConnection()
    view.auth.sessionGeneration++
    view.auth.isLoggedIn = true
    view.response.resolve()
    await retry
    expect(view.router.replace).not.toHaveBeenCalled()
    view.unmount()
  })

  it('does not navigate after the recovery page has been left', async () => {
    const view = recoveryView()
    const retry = view.entry.retryConnection()
    view.unmount()
    view.auth.isLoggedIn = true
    view.response.resolve()
    await retry
    expect(view.router.replace).not.toHaveBeenCalled()
  })
})
