import type { AxiosRequestConfig } from 'axios'
import {
  getNotificationSettings, updateNotificationSettings, testWecomNotification,
  testDingtalkNotification, testEmailNotification, testWebhookNotification,
} from '@/contracts/generated/ledger'
import type { UpdateNotificationSettingsRequest, TestEmailNotificationRequest } from '@/contracts/generated/model'
export type {
  NotificationSetting, UpdateNotificationSettingsRequest as UpdateNotificationParams, NotificationTestResult as TestResult,
} from '@/contracts/generated/model'

export const notificationApi = {
  async getSettings(config?: AxiosRequestConfig) {
    return (await getNotificationSettings(config)).data
  },

  async updateSettings(params: UpdateNotificationSettingsRequest, config?: AxiosRequestConfig) {
    return (await updateNotificationSettings(params, config)).data
  },

  async testWecom(webhook: string, config?: AxiosRequestConfig) {
    return (await testWecomNotification({ webhook }, config)).data
  },

  async testDingtalk(webhook: string, secret?: string, config?: AxiosRequestConfig) {
    return (await testDingtalkNotification({ webhook, secret }, config)).data
  },

  async testEmail(params: TestEmailNotificationRequest, config?: AxiosRequestConfig) {
    return (await testEmailNotification(params, config)).data
  },

  async testWebhook(url: string, secret?: string, config?: AxiosRequestConfig) {
    return (await testWebhookNotification({ url, secret }, config)).data
  }
}
