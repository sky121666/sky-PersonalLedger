import { hasSessionPort } from '@/platform/session/port'
import { ledgerQueryClient } from './client'
import { currentQueryIdentity } from './identity'
import { invalidateLedgerChange, type LedgerChange } from './mutationImpact'
import { sameQueryIdentity, type QueryIdentity } from './keys'

export function publishLedgerChange(change: LedgerChange, owner?: QueryIdentity) {
  if (!hasSessionPort()) return Promise.resolve()
  const current = currentQueryIdentity()
  if (owner && !sameQueryIdentity(current, owner)) return Promise.resolve()
  return invalidateLedgerChange(ledgerQueryClient, owner ?? current, change)
}
