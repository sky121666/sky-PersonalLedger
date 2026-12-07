import type { AxiosRequestConfig } from 'axios'
import { useQueryClient } from '@tanstack/vue-query'
import { ledgerQueryKey, useQueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { systemApi } from './systemApi'
import { notificationApi, type UpdateNotificationParams } from './notificationApi'

export function useSettingsCommands() {
  const client = useQueryClient()
  const identity = useQueryIdentity()
  async function change<Result>(operation: (config: AxiosRequestConfig) => Promise<Result>, resource?: string) {
    const owner = identity.value
    if (owner.userId === null) throw Error('当前用户尚未确认')
    let result: Result
    try {
      result = await operation(sessionRequestOptions(owner))
    } finally {
      if (resource) await client.invalidateQueries({ queryKey: ledgerQueryKey(owner, 'system', resource), refetchType: 'none' })
    }
    if (owner !== identity.value) throw Error('会话已变化，请重新读取设置')
    return result
  }
  return {
    setEntryPath: (path: string) => change(config => systemApi.setEntryPath(path, config), 'entryPath'),
    draftEntryPath: () => change(config => systemApi.generateEntryPath({ draft: true }, config)),
    disableEntryPath: () => change(config => systemApi.disableEntryPath(config), 'entryPath'),
    updateNotifications: (value: UpdateNotificationParams) => change(config => notificationApi.updateSettings(value, config), 'notifications'),
    testWecom: (webhook: string) => change(config => notificationApi.testWecom(webhook, config)),
    testDingtalk: (webhook: string, secret?: string) => change(config => notificationApi.testDingtalk(webhook, secret, config)),
    testEmail: (value: Parameters<typeof notificationApi.testEmail>[0]) => change(config => notificationApi.testEmail(value, config)),
    testWebhook: (url: string, secret?: string) => change(config => notificationApi.testWebhook(url, secret, config)),
  }
}
