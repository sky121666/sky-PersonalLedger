import { createApp, effectScope, reactive } from 'vue'
import { VueQueryPlugin } from '@tanstack/vue-query'
import type { InternalAxiosRequestConfig } from 'axios'
import http from '@/platform/http/client'
import { bindSessionPort } from '@/platform/session/port'
import { createLedgerQueryClient } from '@/platform/query'
import { useHomeOverview, type HomeOverviewOptions } from './useHomeOverview'

export function homeQueryHarness() {
  const session = reactive({ userId: 7 as number | null, sessionGeneration: 1 })
  bindSessionPort({
    accessToken: 'fixture', get userId() { return session.userId },
    get sessionGeneration() { return session.sessionGeneration },
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
  const fixtures: Record<string, unknown | ((config: InternalAxiosRequestConfig) => unknown)> = {
    '/accounts': { list: [], total_assets: 1, total_liabilities: 0, net_assets: 1 },
    '/statistics/overview': { income: 1, expense: 0, balance: 1, income_change: 0, expense_change: 0, daily_average: 0, transaction_count: 0 },
    '/transactions': { list: [], total: 0, page: 1, page_size: 20 },
    '/debt/summary': { total_debt: 0, total_paid: 0, total_principal: 0, progress: 0, active_loans: 0, paid_off_loans: 0, next_payment_day: 0, next_payment_name: '', days_until_next: 0 },
    '/budgets/summary': { total_amount: 0, total_spent: 0, percentage: 0, daily_available: 0, days_remaining: 0, over_budget_categories: [] },
    '/budgets': { total_budget: null, category_budgets: [], member_budgets: [] },
    '/lendings/summary': { total_lend_out: 0, total_borrow_in: 0, active_lend_out: 0, active_borrow_in: 0, settled_lend_out: 0, settled_borrow_in: 0, total_receivable: 0, total_payable: 0, net_lending: 0 },
    '/family/summary': { month: '2026-11', total_expense: 0, members: [] },
    '/ai/reports': [],
  }
  const requests: InternalAxiosRequestConfig[] = []
  const originalAdapter = http.defaults.adapter
  http.defaults.adapter = async config => {
    requests.push(config)
    if (config.method !== 'get' || !(config.url! in fixtures)) throw Error(`Unexpected fixture request: ${config.method} ${config.url}`)
    const fixture = fixtures[config.url!]
    const data = typeof fixture === 'function' ? await fixture(config) : structuredClone(fixture)
    return { data: { code: 0, data }, config, status: 200, statusText: 'OK', headers: {} }
  }
  const client = createLedgerQueryClient()
  const app = createApp({})
  app.use(VueQueryPlugin, { queryClient: client })
  const scopes: ReturnType<typeof effectScope>[] = []
  function run<State>(action: () => State) {
    const scope = effectScope()
    scopes.push(scope)
    return app.runWithContext(() => scope.run(action))!
  }
  return {
    client, session, fixtures, requests, run,
    overview: (options: HomeOverviewOptions = {}) => run(() => useHomeOverview(options)),
    dispose() {
      scopes.forEach(scope => scope.stop())
      client.clear()
      client.unmount()
      http.defaults.adapter = originalAdapter
    },
  }
}
