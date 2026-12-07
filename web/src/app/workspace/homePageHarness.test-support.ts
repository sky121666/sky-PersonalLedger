import { toRef } from 'vue'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { mount } from '@vue/test-utils'
import type { InternalAxiosRequestConfig } from 'axios'
import { useWorkspacePreferencesStore } from './workspacePreferences'
import { homeQueryHarness } from './homeQueryHarness.test-support'
import HomePage from './HomePage.vue'

export function homePageHarness(fail: 'ai' | 'account' | null = null, transactionLoader?: (params: any) => Promise<any>, accountLoader?: () => Promise<any>) {
  const host = homeQueryHarness()
  const data = { list: [], net_assets: 1234, total_assets: 1234, total_liabilities: 0 }
  host.fixtures['/accounts'] = accountLoader || (() => {
    if (fail === 'account') throw Error('account unavailable')
    return data
  })
  if (fail === 'ai') host.fixtures['/ai/reports'] = () => { throw Error('AI unavailable') }
  host.fixtures['/transactions'] = (config: InternalAxiosRequestConfig) => transactionLoader
    ? transactionLoader(config.params)
    : (() => {
      if (config.params.start_date === '2025-02-02') throw Error('date unavailable')
      return { list: config.params.start_date ? [{ id: config.params.start_date, transaction_date: config.params.start_date }] : [], total: config.params.start_date ? 1 : 0 }
    })()
  const pinia = createPinia()
  const preferences = useWorkspacePreferencesStore(pinia)
  if (fail === 'ai') preferences.committed = {
    ...preferences.home,
    widgets: [...preferences.home.widgets, { id: 'ai', kind: 'ai', config: {}, sizes: { desktop: 'medium', mobile: 'medium' } }],
    orders: { desktop: [...preferences.home.orders.desktop, 'ai'], mobile: [...preferences.home.orders.mobile, 'ai'] },
  }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: HomePage }] })
  const wrapper = mount(HomePage, {
    global: { plugins: [pinia, router, [VueQueryPlugin, { queryClient: host.client }]], stubs: { TransactionDialog: true } },
  })
  const setup = (wrapper.vm as unknown as { $: { setupState: Record<string, any> } }).$.setupState
  const entry = Object.fromEntries(Object.entries(setup).map(([key, value]) => [
    key, typeof value === 'function' || key === 'preferences' ? value : toRef(setup, key),
  ]))
  return { ...host, wrapper, entry, data, unmount() { wrapper.unmount(); host.dispose() } }
}
