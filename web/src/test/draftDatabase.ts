import type { DraftDatabase } from '@/modules/transactions/draftDatabase'

// Test the repository's actual validation and revision logic. Real IndexedDB
// transactions and browser restart persistence are covered in the browser suite.
export function memoryDraftDatabase() {
  const records = new Map<string, unknown>()
  const database: DraftDatabase = {
    read: async key => structuredClone(records.get(key)),
    scan: async prefix => [...records].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)),
    change: async (key, update) => {
      const next = update(structuredClone(records.get(key)))
      if (next.value === undefined) records.delete(key)
      else records.set(key, structuredClone(next.value))
      return structuredClone(next.result)
    },
    changeMany: async (keys, update) => {
      const next = update(keys.map(key => structuredClone(records.get(key))))
      keys.forEach((key, index) => {
        if (next.values[index] === undefined) records.delete(key)
        else records.set(key, structuredClone(next.values[index]))
      })
      return structuredClone(next.result)
    },
  }
  return { database, records }
}
