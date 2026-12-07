import { reactive } from 'vue'
import { componentScript as execute, deferred, flushWork } from '@/test/componentScript'

export function componentScript(...args: Parameters<typeof execute>) {
  const [file, exposed, mocks, props, globals] = args
  const mapped = { ...mocks }
  const session = reactive({ userId: 1 as number | null })
  mapped['@/platform/session/port'] = {
    hasSessionPort: () => true,
    getSessionPort: () => ({
      get userId() { return session.userId },
      get sessionGeneration() {
        return (mocks['@/stores/auth'] as { useAuthStore?: () => { sessionGeneration?: number } } | undefined)?.useAuthStore?.().sessionGeneration ?? 0
      },
    }),
  }
  const auth = mocks['@/modules/identity'] as { authApi?: { getProfile: () => Promise<{ id: number }> } } | undefined
  if (auth?.authApi) {
    const authApi = auth.authApi
    mapped['@/modules/identity'] = { ...auth, authApi: {
      ...authApi,
      async getProfile() {
        const profile = await authApi.getProfile()
        session.userId = profile.id
        return profile
      },
    } }
    mapped['@/platform/session/api'] = mapped['@/modules/identity']
  }
  const ports = mocks['@/modules/liabilities'] as Record<string, unknown> | undefined
  for (const name of ['debtApi', 'reminderApi', 'lendingApi']) {
    if (ports?.[name]) {
      mapped[`./${name}`] = { [name]: ports[name] }
      mapped[`../${name}`] = { [name]: ports[name] }
    }
  }
  const transactions = mocks['@/modules/transactions'] as Record<string, unknown> | undefined
  if (transactions?.templateApi) {
    for (const specifier of ['./templateApi', '../templateApi', '@/modules/transactions/templateApi']) {
      mapped[specifier] = { templateApi: transactions.templateApi }
    }
  }
  return execute(file, exposed, mapped, props, globals)
}

export { deferred, flushWork }
