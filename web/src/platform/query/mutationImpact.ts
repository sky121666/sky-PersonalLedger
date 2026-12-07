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
  transaction: [...financialDomains, 'tags'],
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

function nextYearMonth(month: string): string | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month)
  if (!match) return null
  const year = Number(match[1])
  const monthNumber = Number(match[2])
  return monthNumber === 12
    ? `${year + 1}-01`
    : `${year}-${String(monthNumber + 1).padStart(2, '0')}`
}

export async function invalidateLedgerChange(client: QueryClient, identity: QueryIdentity, change: LedgerChange) {
  const domains = change.kind === 'all' || change.kind === 'restore' ? null : impactDomains[change.kind]
  const comparisonMonths = change.months?.length
    ? new Set(change.months.map(nextYearMonth).filter((month): month is string => month !== null))
    : null
  await client.invalidateQueries({
    predicate(query) {
      const [namespace, owner, domain, resource, params] = query.queryKey
      if (namespace !== 'ledger' || !owner || !sameQueryIdentity(owner as QueryIdentity, identity)) return false
      if (domains && !domains.includes(domain as LedgerDomain)) return false
      const parameters = params as Record<string, unknown> | undefined
      if (change.months?.length && typeof parameters?.month === 'string') {
        const matchesMonth = change.months.includes(parameters.month)
        const matchesNextOverview = domain === 'statistics'
          && resource === 'overview'
          && Boolean(comparisonMonths?.has(parameters.month))
        if (!matchesMonth && !matchesNextOverview) return false
      }
      if (change.accountIds?.length && typeof parameters?.accountId === 'string' && !change.accountIds.includes(parameters.accountId)) return false
      return true
    },
  })
}
