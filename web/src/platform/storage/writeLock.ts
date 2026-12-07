import { withIndexedStorageLock } from './indexedLock'

const pendingWrites = new Map<string, Promise<unknown>>()

type LockOutcome<T> = { ok: true; value: T } | { ok: false; error: unknown }

export async function withStorageWriteLock<T>(key: string, operation: () => T): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    // Settle inside LockGrantedCallback so Firefox does not emit a spurious unhandledrejection
    // for the internal Web Locks callback promise when callers catch the outer rejection.
    const outcome = (await navigator.locks.request(
      `personal-ledger:write:${key}`,
      { mode: 'exclusive' },
      async (): Promise<LockOutcome<Awaited<T>>> => {
        try {
          return { ok: true, value: await operation() }
        } catch (error) {
          return { ok: false, error }
        }
      },
    )) as LockOutcome<Awaited<T>>
    if (!outcome.ok) throw outcome.error
    return outcome.value as T
  }
  if (typeof window !== 'undefined') return withIndexedStorageLock(key, operation)
  const previous = pendingWrites.get(key) ?? Promise.resolve()
  const pending = previous.catch(() => undefined).then(operation)
  pendingWrites.set(key, pending)
  try {
    return await pending
  } finally {
    if (pendingWrites.get(key) === pending) pendingWrites.delete(key)
  }
}
