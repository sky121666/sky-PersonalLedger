import { componentScript as execute, deferred, flushWork } from './componentScript'
import { reactive } from 'vue'

export function componentScript(...args: Parameters<typeof execute>) {
  const [file, exposed, mocks, props, globals] = args
  const mapped = { ...mocks }
  const session = reactive({ userId: 1 as number | null })
  mapped['@/platform/session/port'] = {
    hasSessionPort: () => true,
    getSessionPort: () => ({
      get userId() { return session.userId },
      get sessionGeneration() {
        return (mocks['@/stores/auth'] as any)?.useAuthStore?.().sessionGeneration ?? 0
      },
    }),
  }
  const authApi = (mocks['@/modules/identity'] as any)?.authApi
  if (authApi?.getProfile) {
    mapped['@/modules/identity'] = { authApi: {
      ...authApi,
      async getProfile() {
        const profile = await authApi.getProfile()
        session.userId = profile.id
        return profile
      },
    } }
  }
  return execute(file, exposed, mapped, props, globals)
}

export { deferred, flushWork }
