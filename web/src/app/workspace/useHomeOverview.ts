import { computed, nextTick, ref, toValue, watch, type MaybeRef, type MaybeRefOrGetter } from 'vue'
import { useQueries, useQuery, useQueryClient, type QueryKey } from '@tanstack/vue-query'
import dayjs from 'dayjs'
import { inventoryQueries, type Inventory } from '@/modules/inventory'
import { accountQueries } from '@/modules/accounts'
import { budgetQueries } from '@/modules/budgets'
import { statisticsQueries } from '@/modules/statistics'
import { familyQueries } from '@/modules/family'
import { aiQueries } from '@/modules/ai'
import { transactionQueries, type Transaction } from '@/modules/transactions'
import { liabilityQueries } from '@/modules/liabilities'
import { useQueryIdentity } from '@/platform/query'
import { useHomeSpending, type SpendingView } from './home/spending'
import type { ResourceState } from './home/readModels'

export interface HomeOverviewOptions {
  spendingView?: () => SpendingView | undefined
  currentMonth?: MaybeRefOrGetter<string>
  optional?: () => { inventory: boolean; lending: boolean; family: boolean; ai: boolean; budgetDetails: boolean; accountIds: string[] }
}

interface QueryObservation<Data> {
  data: MaybeRef<Data | undefined>
  error: MaybeRef<Error | null>
  isFetching: MaybeRef<boolean>
  dataUpdatedAt: MaybeRef<number>
}

export function useHomeOverview(options: HomeOverviewOptions = {}) {
  const identity = useQueryIdentity()
  const client = useQueryClient()
  const ownerReady = computed(() => identity.value.userId !== null)
  const today = ref(dayjs().format('YYYY-MM-DD'))
  const spending = useHomeSpending(today, () => options.spendingView?.())
  const month = computed(() => toValue(options.currentMonth) ?? today.value.slice(0, 7))
  watch(identity, () => { today.value = dayjs().format('YYYY-MM-DD') }, { flush: 'sync' })
  const optional = computed(() => options.optional?.() ?? {
    inventory: false, lending: true, family: true, ai: true, budgetDetails: false, accountIds: [],
  })
  const accountIds = computed(() => [...new Set(optional.value.accountIds)])
  const reads = computed(() => ({
    accounts: accountQueries.list(identity.value),
    overview: statisticsQueries.overview(identity.value, month.value),
    budget: budgetQueries.summary(identity.value),
    debt: liabilityQueries.reminderSummary(identity.value),
    recentTransactions: transactionQueries.list(identity.value, { page_size: 20 }),
    lending: { ...liabilityQueries.lendingSummary(identity.value), enabled: ownerReady.value && optional.value.lending },
    family: { ...familyQueries.summary(identity.value, month.value), enabled: ownerReady.value && optional.value.family },
    ai: { ...aiQueries.reports(identity.value), enabled: ownerReady.value && optional.value.ai },
    budgetDetails: { ...budgetQueries.list(identity.value, month.value), enabled: ownerReady.value && optional.value.budgetDetails },
  }))
  const queries = {
    accounts: useQuery(computed(() => reads.value.accounts)),
    overview: useQuery(computed(() => reads.value.overview)),
    budget: useQuery(computed(() => reads.value.budget)),
    debt: useQuery(computed(() => reads.value.debt)),
    recentTransactions: useQuery(computed(() => reads.value.recentTransactions)),
    lending: useQuery(computed(() => reads.value.lending)),
    family: useQuery(computed(() => reads.value.family)),
    ai: useQuery(computed(() => reads.value.ai)),
    budgetDetails: useQuery(computed(() => reads.value.budgetDetails)),
  }
  const inventoryReads = computed(() => ownerReady.value && optional.value.inventory
    ? [inventoryQueries.current(identity.value)] : [])
  const inventoryResults = useQueries({ queries: inventoryReads })
  const inventory = computed(() => resource<Inventory>(inventoryResults.value[0],
    inventoryReads.value[0]?.queryKey ?? [], optional.value.inventory, '物品待办'))
  const accountReads = computed(() => accountIds.value.map(id =>
    transactionQueries.list(identity.value, { account_id: id, page_size: 3 }),
  ))
  const accountTransactionQueries = useQueries({ queries: accountReads })

  function resource<Data>(observation: QueryObservation<Data> | undefined, key: QueryKey, enabled: boolean, label: string): ResourceState<Data> {
    toValue(observation?.data)
    toValue(observation?.error)
    toValue(observation?.isFetching)
    toValue(observation?.dataUpdatedAt)
    const current = client.getQueryState<Data>(key)
    const queryKey = JSON.stringify(key)
    if (!ownerReady.value) return { phase: 'loading', data: null, receivedAt: null, queryKey }
    if (!enabled) return { phase: 'idle', data: null, receivedAt: null, queryKey }
    return {
      phase: current?.status === 'error' ? 'error'
        : current?.data !== undefined ? 'ready' : current?.fetchStatus === 'fetching' ? 'loading' : 'idle',
      data: current?.data ?? null,
      receivedAt: current?.dataUpdatedAt || null,
      queryKey,
      ...(current?.status === 'error' ? { error: `${label}加载失败` } : {}),
    }
  }

  const accounts = computed(() => resource(queries.accounts, reads.value.accounts.queryKey, true, '账户资产'))
  const overview = computed(() => resource(queries.overview, reads.value.overview.queryKey, true, '本月收支'))
  const budget = computed(() => resource(queries.budget, reads.value.budget.queryKey, true, '预算'))
  const debt = computed(() => resource(queries.debt, reads.value.debt.queryKey, true, '还款提醒'))
  const recentTransactions = computed(() => {
    const result = resource(queries.recentTransactions, reads.value.recentTransactions.queryKey, true, '近期交易')
    return { ...result, data: result.data ? sortTransactions(result.data.list) : null }
  })
  const lending = computed(() => resource(queries.lending, reads.value.lending.queryKey, optional.value.lending, '借贷'))
  const family = computed(() => resource(queries.family, reads.value.family.queryKey, optional.value.family, '家庭成员'))
  const ai = computed(() => resource(queries.ai, reads.value.ai.queryKey, optional.value.ai, 'AI 分析'))
  const budgetDetails = computed(() => resource(queries.budgetDetails, reads.value.budgetDetails.queryKey, optional.value.budgetDetails, '分类预算'))
  const accountTransactions = computed(() => Object.fromEntries(accountIds.value.map((id, index) => {
    const result = resource(accountTransactionQueries.value[index], accountReads.value[index]!.queryKey, true, '账户记录')
    return [id, { ...result, data: result.data ? sortTransactions(result.data.list) : null }]
  })))
  const core = computed(() => [
    ['账户资产', accounts.value], ['本月收支', overview.value], ['近期交易', recentTransactions.value],
    ['债务提醒', debt.value], ['预算', budget.value],
  ] as const)
  const extras = computed(() => [
    ['物品待办', inventory.value], ['借贷', lending.value], ['家庭成员', family.value], ['AI 分析', ai.value], ['分类预算', budgetDetails.value],
    ...Object.entries(accountTransactions.value).map(([id, result]) => [`账户记录:${id}`, result] as const),
  ] as const)
  const failures = computed(() => [...core.value, ...extras.value].filter(([, result]) => result.phase === 'error').map(([label]) => label))
  const loading = computed(() => !ownerReady.value || [
    ...Object.values(queries).map(query => query.isFetching.value),
    ...inventoryResults.value.map(query => query.isFetching),
    ...accountTransactionQueries.value.map(query => query.isFetching),
  ].some(Boolean))
  const accountsLoading = computed(() => !ownerReady.value || queries.accounts.isFetching.value)
  const reloadAccounts = () => queries.accounts.refetch({ cancelRefetch: false })
  const lastLoadedAt = computed(() => Math.max(0, ...core.value.map(([, result]) => result.receivedAt ?? 0)) || null)
  const values = computed(() => ({
    accounts: accounts.value.data, overview: overview.value.data, budget: budget.value.data, debt: debt.value.data,
    recentTransactions: recentTransactions.value.data ?? [], lending: lending.value.data, family: family.value.data,
    aiReport: ai.value.data?.[0] ?? null,
  }))

  async function loadOptional(force = false): Promise<'success' | 'partial' | 'stale'> {
    const owner = JSON.stringify(identity.value)
    if (!ownerReady.value) return 'partial'
    today.value = dayjs().format('YYYY-MM-DD')
    const freshness = force ? { staleTime: 0 } : {}
    await Promise.allSettled([
      reads.value.lending.enabled ? client.fetchQuery({ ...reads.value.lending, ...freshness }) : undefined,
      reads.value.family.enabled ? client.fetchQuery({ ...reads.value.family, ...freshness }) : undefined,
      reads.value.ai.enabled ? client.fetchQuery({ ...reads.value.ai, ...freshness }) : undefined,
      reads.value.budgetDetails.enabled ? client.fetchQuery({ ...reads.value.budgetDetails, ...freshness }) : undefined,
      ...inventoryReads.value.map(read => client.fetchQuery({ ...read, ...freshness })),
      ...accountReads.value.map(read => client.fetchQuery({ ...read, ...freshness })),
    ])
    if (owner !== JSON.stringify(identity.value)) return 'stale'
    return extras.value.some(([, result]) => result.phase === 'error') ? 'partial' : 'success'
  }

  async function load(): Promise<'success' | 'partial' | 'failed' | 'stale'> {
    const owner = JSON.stringify(identity.value)
    if (!ownerReady.value) return 'failed'
    today.value = dayjs().format('YYYY-MM-DD')
    await nextTick()
    if (owner !== JSON.stringify(identity.value)) return 'stale'
    await Promise.allSettled([
      queries.accounts.refetch({ cancelRefetch: false }), queries.overview.refetch({ cancelRefetch: false }),
      queries.recentTransactions.refetch({ cancelRefetch: false }), queries.debt.refetch({ cancelRefetch: false }),
      queries.budget.refetch({ cancelRefetch: false }), loadOptional(true), spending.reload(),
    ])
    if (owner !== JSON.stringify(identity.value)) return 'stale'
    if ([accounts, overview, recentTransactions].some(result => result.value.phase === 'error')) return 'failed'
    return failures.value.length || spending.state.value?.phase === 'error' ? 'partial' : 'success'
  }

  return {
    inventory, accounts, overview, budget, debt, recentTransactions, lending, family, ai, budgetDetails, accountTransactions,
    spending: spending.state, ownerReady, month, failures, loading, accountsLoading, reloadAccounts, lastLoadedAt, values, load, loadOptional,
  }
}

function sortTransactions(transactions: Transaction[]) {
  return [...transactions].sort((first, second) =>
    new Date(second.transaction_date).getTime() - new Date(first.transaction_date).getTime(),
  )
}
