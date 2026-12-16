import { vi } from 'vitest'
import { transactionDraftDatabase } from '@/platform/storage/ledgerDatabase'

export function mockAdjustmentDatabase() {
  const records = new Map<string, unknown>()
  vi.spyOn(transactionDraftDatabase, 'read').mockImplementation(async key => structuredClone(records.get(key)))
  vi.spyOn(transactionDraftDatabase, 'change').mockImplementation(async (key, update) => {
    const next = update(structuredClone(records.get(key)))
    records.set(key, structuredClone(next.value))
    return next.result
  })
  return records
}
