import { computed } from 'vue'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/vue-query'
import { accountQueries } from '@/modules/accounts'
import { ledgerQueryKey, useQueryIdentity, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import { debtApi, type DebtCapabilities, type DebtOperationQuery, type DebtOperation, type DebtPlan } from './debtApi'
import { lendingApi } from './lendingApi'
import { reminderApi } from './reminderApi'

export function supportsDebtCommands(capabilities: DebtCapabilities | null | undefined) {
  return capabilities?.contract_version === 1 && capabilities.multiple_plans === true
    && capabilities.explicit_allocation === true && capabilities.reversal === true
}

function requireIdentity(identity: QueryIdentity) {
  if (identity.userId === null) throw Error('当前用户尚未确认')
}

export const liabilityQueries = {
  capabilities(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'debts', 'capabilities'),
      enabled: identity.userId !== null,
      queryFn: async ({ signal }) => {
        requireIdentity(identity)
        try { return await debtApi.capabilities(sessionRequestOptions(identity, signal)) }
        catch (error) {
          if (error instanceof SessionUnavailableError || (error as { status?: number }).status !== 404) throw error
          return null
        }
      },
    })
  },
  reminderSummary(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'reminders', 'summary'),
      enabled: identity.userId !== null,
      queryFn: ({ signal }) => {
        requireIdentity(identity)
        return reminderApi.getDebtSummary(sessionRequestOptions(identity, signal))
      },
    })
  },
  lendingSummary(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'lendings', 'summary'),
      enabled: identity.userId !== null,
      queryFn: ({ signal }) => {
        requireIdentity(identity)
        return lendingApi.getSummary(sessionRequestOptions(identity, signal))
      },
    })
  },
  workspace(identity: QueryIdentity, accountId = '', query: DebtOperationQuery = {}) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'debts', 'workspace', { ...(accountId ? { accountId } : {}), ...query }),
      enabled: identity.userId !== null,
      queryFn: async ({ signal, client }) => {
        requireIdentity(identity)
        const config = sessionRequestOptions(identity, signal)
        const capabilities = await client.fetchQuery(liabilityQueries.capabilities(identity))
        if (!supportsDebtCommands(capabilities)) {
          return { capabilities, plans: [] as DebtPlan[], operations: [] as DebtOperation[] }
        }
        if (signal.aborted) throw Error('请求已取消')
        const [plans, operations] = await Promise.all([
          debtApi.plans(config), debtApi.operations(accountId, query, config),
        ])
        return { capabilities, plans: plans ?? [], operations: operations ?? [] }
      },
    })
  },
  operations(identity: QueryIdentity, accountId = '', query: DebtOperationQuery = {}) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'debts', 'operations', { ...(accountId ? { accountId } : {}), ...query }),
      enabled: identity.userId !== null,
      queryFn: ({ signal }) => {
        requireIdentity(identity)
        return debtApi.operations(accountId, query, sessionRequestOptions(identity, signal))
      },
    })
  },
  operation(identity: QueryIdentity, operationId: string) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'debts', 'operation', { operationId }),
      enabled: identity.userId !== null && !!operationId,
      queryFn: ({ signal }) => {
        requireIdentity(identity)
        return debtApi.details(operationId, sessionRequestOptions(identity, signal))
      },
    })
  },
  reminders(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'reminders', 'list'),
      enabled: identity.userId !== null,
      queryFn: ({ signal }) => {
        requireIdentity(identity)
        return reminderApi.getList(undefined, sessionRequestOptions(identity, signal))
      },
    })
  },
  lendings(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'lendings', 'list', { includeSettled: true }),
      enabled: identity.userId !== null,
      queryFn: ({ signal }) => {
        requireIdentity(identity)
        return lendingApi.list(true, sessionRequestOptions(identity, signal))
      },
    })
  },
}

export function useReminderReads() {
  const identity = useQueryIdentity()
  const client = useQueryClient()
  const options = computed(() => liabilityQueries.reminders(identity.value))
  const reads = useQuery(options)
  const accountOptions = computed(() => accountQueries.list(identity.value, false))
  const accounts = useQuery(accountOptions)
  const summaryOptions = computed(() => liabilityQueries.reminderSummary(identity.value))
  const summary = useQuery(summaryOptions)
  const sources = [reads, accounts, summary]
  const data = computed(() => {
    void reads.data.value; void accounts.data.value; void summary.data.value
    if (identity.value.userId === null) return undefined
    const reminders = client.getQueryData(options.value.queryKey)
    const accountData = client.getQueryData(accountOptions.value.queryKey)
    const summaryData = client.getQueryData(summaryOptions.value.queryKey)
    if (reminders === undefined && accountData === undefined && summaryData === undefined) return undefined
    return { reminders: reminders ?? [], accounts: accountData?.list ?? [], summary: summaryData ?? null }
  })
  const error = computed(() => {
    for (const source of sources) void source.error.value
    if (identity.value.userId === null) return null
    return client.getQueryState(options.value.queryKey)?.error
      ?? client.getQueryState(accountOptions.value.queryKey)?.error
      ?? client.getQueryState(summaryOptions.value.queryKey)?.error ?? null
  })
  const isFetching = computed(() => identity.value.userId !== null && sources.some(source => source.isFetching.value))
  const hasLoaded = computed(() => {
    for (const source of sources) void source.data.value
    return identity.value.userId !== null && [options.value, accountOptions.value, summaryOptions.value]
      .every(source => client.getQueryState(source.queryKey)?.data !== undefined)
  })
  return { data, error, isFetching, hasLoaded, async refresh() {
    if (identity.value.userId === null) return { error: null }
    const failures = sources.filter(source => source.error.value !== null)
    await Promise.allSettled((failures.length ? failures : sources).map(source => source.refetch({ cancelRefetch: false })))
    return { error: error.value }
  } }
}

export function useLendingReads() {
  const identity = useQueryIdentity()
  const client = useQueryClient()
  const options = computed(() => liabilityQueries.lendings(identity.value))
  const reads = useQuery(options)
  const accountOptions = computed(() => accountQueries.list(identity.value, false))
  const accounts = useQuery(accountOptions)
  const summaryOptions = computed(() => liabilityQueries.lendingSummary(identity.value))
  const summary = useQuery(summaryOptions)
  const sources = [reads, accounts, summary]
  const data = computed(() => {
    void reads.data.value; void accounts.data.value; void summary.data.value
    if (identity.value.userId === null) return undefined
    const lendings = client.getQueryData(options.value.queryKey)
    const accountData = client.getQueryData(accountOptions.value.queryKey)
    const summaryData = client.getQueryData(summaryOptions.value.queryKey)
    if (lendings === undefined && accountData === undefined && summaryData === undefined) return undefined
    return { lendings: lendings ?? [], accounts: (accountData?.list ?? []).filter(account => !account.is_archived), summary: summaryData ?? null }
  })
  const error = computed(() => {
    for (const source of sources) void source.error.value
    if (identity.value.userId === null) return null
    return client.getQueryState(options.value.queryKey)?.error
      ?? client.getQueryState(accountOptions.value.queryKey)?.error
      ?? client.getQueryState(summaryOptions.value.queryKey)?.error ?? null
  })
  const isFetching = computed(() => identity.value.userId !== null && sources.some(source => source.isFetching.value))
  const hasLoaded = computed(() => {
    for (const source of sources) void source.data.value
    return identity.value.userId !== null && [options.value, accountOptions.value, summaryOptions.value]
      .every(source => client.getQueryState(source.queryKey)?.data !== undefined)
  })
  return { data, error, isFetching, hasLoaded, async refresh() {
    if (identity.value.userId === null) return { error: null }
    const failures = sources.filter(source => source.error.value !== null)
    await Promise.allSettled((failures.length ? failures : sources).map(source => source.refetch({ cancelRefetch: false })))
    return { error: error.value }
  } }
}
