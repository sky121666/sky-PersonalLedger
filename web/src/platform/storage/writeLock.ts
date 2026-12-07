import { withIndexedStorageLock } from './indexedLock'

const pendingWrites = new Map<string, Promise<unknown>>()

export async function withStorageWriteLock<T>(key: string, operation: () => T): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request(`personal-ledger:write:${key}`, { mode: 'exclusive' }, async () => operation())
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
