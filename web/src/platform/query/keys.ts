export interface QueryIdentity {
  origin: string
  apiBase: string
  userId: number | null
  sessionGeneration: number
}

export type LedgerDomain =
  | 'accounts' | 'accountLogs' | 'categories' | 'tags' | 'transactions' | 'templates'
  | 'debts' | 'reminders' | 'lendings' | 'netWorth' | 'budgets' | 'family'
  | 'statistics' | 'reports' | 'inventory' | 'ai' | 'identity' | 'system' | 'dataTools'

export function ledgerQueryKey(
  identity: QueryIdentity,
  domain: LedgerDomain,
  resource: string,
  parameters: Readonly<Record<string, unknown>> = {},
) {
  return ['ledger', { ...identity }, domain, resource, parameters] as const
}

export function sameQueryIdentity(first: QueryIdentity, second: QueryIdentity) {
  return first.origin === second.origin && first.apiBase === second.apiBase
    && first.userId === second.userId && first.sessionGeneration === second.sessionGeneration
}
