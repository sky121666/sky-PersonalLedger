import type { QueryClient } from '@tanstack/vue-query'
import { sameQueryIdentity, type LedgerDomain, type QueryIdentity } from './keys'

export interface LedgerChange {
  kind: 'transaction' | 'account' | 'classification' | 'template' | 'debt' | 'reminder'
    | 'lending' | 'netWorth' | 'budget' | 'family' | 'inventory' | 'ai' | 'system' | 'restore' | 'all'
  months?: readonly string[]
  accountIds?: readonly string[]
}

const financialDomains: readonly LedgerDomain[] = [
  'accounts', 'accountLogs', 'transactions', 'debts', 'reminders', 'lendings',
  'netWorth', 'budgets', 'family', 'statistics', 'reports',
]

const impactDomains: Record<Exclude<LedgerChange['kind'], 'all' | 'restore'>, readonly LedgerDomain[]> = {
  transaction: financialDomains,
  account: [...financialDomains, 'templates'],
  classification: ['categories', 'tags', 'transactions', 'templates', 'budgets', 'family', 'statistics', 'reports'],
  template: ['templates'],
  debt: financialDomains,
  reminder: financialDomains,
  lending: financialDomains,
  netWorth: ['netWorth'],
  budget: ['budgets', 'family', 'statistics', 'reports'],
  family: ['family', 'transactions', 'templates', 'budgets', 'statistics', 'reports'],
  inventory: ['inventory'],
  ai: ['ai'],
  system: ['system', 'identity'],
}

export async function invalidateLedgerChange(client: QueryClient, identity: QueryIdentity, change: LedgerChange) {
  const domains = change.kind === 'all' || change.kind === 'restore' ? null : impactDomains[change.kind]
  await client.invalidateQueries({
    predicate(query) {
      const [namespace, owner, domain, , params] = query.queryKey
      if (namespace !== 'ledger' || !owner || !sameQueryIdentity(owner as QueryIdentity, identity)) return false
      if (domains && !domains.includes(domain as LedgerDomain)) return false
      const parameters = params as Record<string, unknown> | undefined
      if (change.months?.length && typeof parameters?.month === 'string' && !change.months.includes(parameters.month)) return false
      if (change.accountIds?.length && typeof parameters?.accountId === 'string' && !change.accountIds.includes(parameters.accountId)) return false
      return true
    },
  })
}
