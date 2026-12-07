import { reactive } from 'vue'
import { memoryDraftDatabase } from './draftDatabase'

export function transactionDialogEnvironment(
  session = new Map<string, string>(),
  database = memoryDraftDatabase().database,
) {
  const auth = reactive({ sessionGeneration: 0, isLoggedIn: true })
  return {
    auth, database,
    mocks: {
      '@/stores/auth': { useAuthStore: () => auth },
      '@/modules/transactions/draftDatabase': { transactionDraftDatabase: database },
      './draftDatabase': { transactionDraftDatabase: database },
      '@/modules/transactions/fileApi': { fileApi: {
        upload: async () => { throw Error('Unexpected upload in transaction script test') },
        previewObjectUrl: async () => { throw Error('Unexpected attachment read in transaction script test') },
      } },
    },
    globals: {
      Blob,
      ArrayBuffer,
      Event,
      window: new EventTarget(),
      sessionStorage: {
        getItem: (key: string) => session.get(key) ?? null,
        setItem: (key: string, value: string) => { session.set(key, value) },
        removeItem: (key: string) => { session.delete(key) },
      },
    },
  }
}
