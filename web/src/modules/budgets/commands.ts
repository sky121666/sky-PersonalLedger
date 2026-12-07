import { ledgerQueryClient, invalidateLedgerChange, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { budgetApi, type BudgetRevisionRequest } from './api'

export async function saveBudgetRevision(identity: QueryIdentity, request: BudgetRevisionRequest, client = ledgerQueryClient) {
  if (identity.userId === null) throw Error('当前用户尚未确认')
  const result = await budgetApi.setRevision(request, sessionRequestOptions(identity))
  await invalidateLedgerChange(client, identity, { kind: 'budget' })
  return result
}
