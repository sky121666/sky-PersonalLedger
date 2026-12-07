import { computed, reactive } from 'vue'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/vue-query'
import { ledgerQueryKey, useQueryIdentity, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { aiApi, type AIProvider, type AIReportScheduleSettings } from './api'

export function publicAIProviders(value: AIProvider[]): AIProvider[] {
  if (!Array.isArray(value) || value.some(item => !item || typeof item.id !== 'string' || !item.id ||
    typeof item.name !== 'string' || typeof item.base_url !== 'string' || typeof item.model !== 'string' ||
    typeof item.provider_type !== 'string' || typeof item.enabled !== 'boolean')) throw Error('Invalid providers')
  return value.map(item => ({
    id: item.id, name: item.name, provider_type: item.provider_type, base_url: item.base_url,
    model: item.model, enabled: item.enabled, created_at: item.created_at, updated_at: item.updated_at,
  }))
}

function scheduleSettings(value: AIReportScheduleSettings) {
  if (!value || typeof value.enabled !== 'boolean' || typeof value.weekly_enabled !== 'boolean' ||
    typeof value.monthly_enabled !== 'boolean' || !Number.isInteger(value.hour) || value.hour < 0 || value.hour > 23) {
    throw Error('Invalid schedule')
  }
  return value
}

export const aiQueries = {
  providers(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'ai', 'providers'),
      enabled: identity.userId !== null,
      queryFn: async ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return publicAIProviders(await aiApi.listProviders(sessionRequestOptions(queryKey[1], signal)))
      },
    })
  },
  presets(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'ai', 'presets'),
      enabled: identity.userId !== null,
      queryFn: async ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        const value = await aiApi.listProviderPresets(sessionRequestOptions(queryKey[1], signal))
        if (!Array.isArray(value)) throw Error('Invalid presets')
        return value
      },
    })
  },
  reports(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'ai', 'reports'),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return aiApi.listReports(sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
  schedule(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'ai', 'schedule'),
      enabled: identity.userId !== null,
      queryFn: async ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return scheduleSettings(await aiApi.getScheduleSettings(sessionRequestOptions(queryKey[1], signal)))
      },
    })
  },
}

export function useAIReads() {
  const identity = useQueryIdentity()
  const client = useQueryClient()
  const options = computed(() => ({
    providers: aiQueries.providers(identity.value), presets: aiQueries.presets(identity.value),
    reports: aiQueries.reports(identity.value), schedule: aiQueries.schedule(identity.value),
  }))
  const active = reactive({ providers: false, presets: false, reports: false, schedule: false })
  const lastRead = { providers: null as QueryIdentity | null, presets: null as QueryIdentity | null,
    reports: null as QueryIdentity | null, schedule: null as QueryIdentity | null }
  const state = {
    providers: useQuery(computed(() => ({ ...options.value.providers, enabled: active.providers && identity.value.userId !== null }))),
    presets: useQuery(computed(() => ({ ...options.value.presets, enabled: active.presets && identity.value.userId !== null }))),
    reports: useQuery(computed(() => ({ ...options.value.reports, enabled: active.reports && identity.value.userId !== null }))),
    schedule: useQuery(computed(() => ({ ...options.value.schedule, enabled: active.schedule && identity.value.userId !== null }))),
  }
  return {
    identity,
    options,
    client,
    state,
    providers: () => {
      if (lastRead.providers === identity.value) void client.cancelQueries({ queryKey: options.value.providers.queryKey })
      lastRead.providers = identity.value
      active.providers = true
      return client.fetchQuery({ ...options.value.providers, staleTime: 0 })
    },
    presets: () => {
      if (lastRead.presets === identity.value) void client.cancelQueries({ queryKey: options.value.presets.queryKey })
      lastRead.presets = identity.value
      active.presets = true
      return client.fetchQuery({ ...options.value.presets, staleTime: 0 })
    },
    reports: () => {
      if (lastRead.reports === identity.value) void client.cancelQueries({ queryKey: options.value.reports.queryKey })
      lastRead.reports = identity.value
      active.reports = true
      return client.fetchQuery({ ...options.value.reports, staleTime: 0 })
    },
    schedule: () => {
      if (lastRead.schedule === identity.value) void client.cancelQueries({ queryKey: options.value.schedule.queryKey })
      lastRead.schedule = identity.value
      active.schedule = true
      return client.fetchQuery({ ...options.value.schedule, staleTime: 0 })
    },
  }
}
