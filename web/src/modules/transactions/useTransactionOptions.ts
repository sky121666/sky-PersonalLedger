import { computed, nextTick, toValue, type MaybeRefOrGetter } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { useQueryIdentity } from '@/platform/query'
import { accountQueries } from '@/modules/accounts'
import { classificationQueries } from '@/modules/classification'
import { familyQueries } from '@/modules/family'
import type { TransactionDialogOptions } from './transactionDialogOptions'

/** A reactive projection of domain queries, never a second options cache. */
function useOptionSources(includeArchived: MaybeRefOrGetter<boolean>, enabled: MaybeRefOrGetter<boolean>, full: boolean) {
  const identity = useQueryIdentity()
  const client = useQueryClient()
  const active = computed(() => identity.value.userId !== null && toValue(enabled))
  const accountOptions = computed(() => ({ ...accountQueries.list(identity.value, toValue(includeArchived)), enabled: active.value }))
  const categoryOptions = computed(() => ({ ...classificationQueries.categories(identity.value), enabled: active.value }))
  const tagOptions = computed(() => ({ ...classificationQueries.tags(identity.value), enabled: active.value && full }))
  const memberOptions = computed(() => ({ ...familyQueries.members(identity.value), enabled: active.value && full }))
  const accountQuery = useQuery(accountOptions)
  const categoryQuery = useQuery(categoryOptions)
  const tagQuery = useQuery(tagOptions)
  const memberQuery = useQuery(memberOptions)
  const sources = [
    { name: 'accounts' as const, query: accountQuery, options: accountOptions, fetch: () => client.fetchQuery({ ...accountOptions.value, staleTime: 0 }) },
    { name: 'categories' as const, query: categoryQuery, options: categoryOptions, fetch: () => client.fetchQuery({ ...categoryOptions.value, staleTime: 0 }) },
    ...(full ? [
      { name: 'tags' as const, query: tagQuery, options: tagOptions, fetch: () => client.fetchQuery({ ...tagOptions.value, staleTime: 0 }) },
      { name: 'familyMembers' as const, query: memberQuery, options: memberOptions, fetch: () => client.fetchQuery({ ...memberOptions.value, staleTime: 0 }) },
    ] : []),
  ]
  const failures = computed<TransactionDialogOptions['failures']>(() => {
    const result: TransactionDialogOptions['failures'] = {}
    if (identity.value.userId === null) return result
    for (const source of sources) {
      void source.query.error.value
      const state = client.getQueryState(source.options.value.queryKey)
      if (state?.status === 'error') result[source.name] = state.error
    }
    return result
  })
  const data = computed<TransactionDialogOptions>(() => {
    // Observer data schedules reactive updates. Exact current keys prevent a
    // previous user's observer result leaking during Vue's next-tick update.
    void accountQuery.data.value; void categoryQuery.data.value
    void tagQuery.data.value; void memberQuery.data.value
    return {
      accounts: identity.value.userId === null ? [] : client.getQueryData(accountOptions.value.queryKey)?.list ?? [],
      categories: identity.value.userId === null ? [] : client.getQueryData(categoryOptions.value.queryKey) ?? [],
      tags: !full || identity.value.userId === null ? [] : client.getQueryData(tagOptions.value.queryKey) ?? [],
      familyMembers: !full || identity.value.userId === null ? [] : client.getQueryData(memberOptions.value.queryKey) ?? [],
      failures: failures.value,
    }
  })
  const isFetching = computed(() => active.value && sources.some(source => source.query.isFetching.value))
  const hasLoaded = computed(() => active.value && sources.every(source => {
    void source.query.data.value
    return client.getQueryState(source.options.value.queryKey)?.data !== undefined
  }))

  async function load(retryFailed = false) {
    if (!active.value) return
    await Promise.allSettled(sources.filter(source => {
      const state = client.getQueryState(source.options.value.queryKey)
      // Reuse fresh success and any in-flight promise. Explicit retry only
      // re-reads failed sources; it must not abort another consumer's read.
      return state?.fetchStatus === 'fetching' || state?.data === undefined
        || state?.isInvalidated || (retryFailed && state?.status === 'error')
    }).map(source => source.fetch()))
    await nextTick()
  }
  return { data, failures, isFetching, hasLoaded, load }
}

export function useTransactionOptions(includeArchived: MaybeRefOrGetter<boolean> = false, enabled: MaybeRefOrGetter<boolean> = true) {
  return useOptionSources(includeArchived, enabled, true)
}

export function useTemplateOptions() {
  return useOptionSources(false, true, false)
}
