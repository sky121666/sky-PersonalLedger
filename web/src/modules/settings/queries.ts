import { computed } from 'vue'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/vue-query'
import { ledgerQueryKey, useQueryIdentity, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { systemApi } from './systemApi'
import { notificationApi } from './notificationApi'
import type { NotificationSetting } from './notificationApi'
import { listTransactions } from '@/contracts/generated/ledger'
import { accountQueries } from '@/modules/accounts/index'

const notificationPublicFields = new Set([
  'id', 'user_id', 'enabled', 'wecom_enabled', 'dingtalk_enabled', 'email_enabled',
  'smtp_host', 'smtp_port', 'smtp_user', 'smtp_from', 'email_to', 'webhook_enabled',
  'notify_payment_due', 'notify_budget_alert', 'notify_lending_due', 'notify_inventory_expiry', 'notify_login',
  'notify_annual_report', 'advance_days', 'created_at', 'updated_at',
])

export const settingsQueries = {
  transactionCount(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'transactions', 'settingsCount'),
      enabled: identity.userId !== null,
      queryFn: async ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        const response = await listTransactions({ page: 1, page_size: 1 }, sessionRequestOptions(queryKey[1], signal))
        return response.data.total
      },
    })
  },
  entryPath(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'system', 'entryPath'),
      enabled: identity.userId !== null,
      queryFn: ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        return systemApi.getEntryPath(sessionRequestOptions(queryKey[1], signal))
      },
    })
  },
  notifications(identity: QueryIdentity) {
    return queryOptions({
      queryKey: ledgerQueryKey(identity, 'system', 'notifications'),
      enabled: identity.userId !== null,
      gcTime: 0,
      queryFn: async ({ queryKey, signal }) => {
        if (queryKey[1].userId === null) throw Error('当前用户尚未确认')
        const value = await notificationApi.getSettings(sessionRequestOptions(queryKey[1], signal))
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('通知配置格式无效')
        return Object.fromEntries(Object.entries(value).filter(([key]) => notificationPublicFields.has(key))) as unknown as NotificationSetting
      },
    })
  },
}

export function useSettingsStatistics() {
  const identity = useQueryIdentity()
  const transactions = useQuery(computed(() => settingsQueries.transactionCount(identity.value)))
  const accounts = useQuery(computed(() => accountQueries.list(identity.value)))
  return {
    totalTransactions: computed(() => transactions.data.value ?? null),
    accountCount: computed(() => accounts.data.value?.list.length ?? null),
  }
}

export function useSettingsReads() {
  const identity = useQueryIdentity()
  const client = useQueryClient()
  return {
    entryPath: () => client.fetchQuery({ ...settingsQueries.entryPath(identity.value), staleTime: 0 }),
    notifications: () => client.fetchQuery({ ...settingsQueries.notifications(identity.value), staleTime: 0 }),
  }
}
