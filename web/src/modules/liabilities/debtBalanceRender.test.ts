import { readFileSync } from 'node:fs'
import { compile, createSSRApp, h, ref } from 'vue'
import { parse } from 'vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it, vi } from 'vitest'
import { componentScript, flushWork } from '@/test/componentScript'

function debtView(account: Record<string, unknown> | null, plans: Record<string, unknown>[] = [{ id: 'p1', account_id: 'acc', name: '家电分期', principal_balance: 60,
  interest_balance: 20, principal_paid: 500, interest_paid: 50, status: 'active', estimated_interest: null }]) {
  const workspace = {
    capabilities: ref({ operation_history: true, external_cash_interest: false }),
    accounts: ref(account ? [account] : []),
    plans: ref(account ? plans : []),
    operations: ref([]),
    loading: ref(false), hasLoaded: ref(true), loadError: ref(''), pending: ref(null), journalError: ref(''),
    saving: ref(false), writeError: ref(''), detail: ref(null), detailLoading: ref(false), detailError: ref(''),
    supported: ref(true), canWrite: ref(true), hasMoreOperations: ref(false), historyLoading: ref(false), historyError: ref(''),
    loadData: vi.fn(async () => {}), openOperation: vi.fn(async () => {}), closeOperation: vi.fn(),
    execute: vi.fn(async () => true), loadMoreOperations: vi.fn(async () => {}),
  }
  const view = componentScript('modules/liabilities/pages/DebtPage.vue', [
    'balanceBreakdown', 'balanceAriaLabel', 'formatDebtMoney', 'totals', 'scope', 'uiWrappingRow',
    'canWrite', 'accountUsable', 'openPayment', 'loadData',
  ], {
    '../workspace': { useDebtWorkspace: () => workspace },
    'vue-router': { useRoute: () => ({ query: { account_id: account ? 'acc' : 'all' } }), useRouter: () => ({ push() {}, replace() {} }) },
    '@/platform/query': { useQueryClient: () => ({ fetchQuery: async () => ({}) }), useQueryIdentity: () => ref({ userId: 7 }) },
    '@/design-system/retryFocus': { retryWithFocus: (_event: Event, action: () => unknown) => action() },
  })
  return { ...view, unmount: () => view.unmount() }
}

async function renderOverview(account: Record<string, unknown>, plans?: Record<string, unknown>[]) {
  const view = debtView(account, plans)
  try {
    await view.entry.loadData()
    await flushWork()
    const template = parse(readFileSync('src/modules/liabilities/pages/DebtPage.vue', 'utf8')).descriptor.template!
    const sections = template.ast!.children.flatMap(function walk(node: any): any[] {
      if (node.type === 1 && node.props.some((prop: any) => prop.name === 'aria-label' && prop.value?.content === '分期余额概览')) return [node.loc.source]
      return (node.children || []).flatMap(walk)
    })
    expect(sections).toHaveLength(1)
    const app = createSSRApp({
      components: { ArrowUpRight: { render: () => h('span') } },
      setup: () => view.entry,
      render: compile(sections[0]),
    })
    return { html: (await renderToString(app)).replace(/<!--[\s\S]*?-->/g, ''), entry: view.entry }
  } finally { view.unmount() }
}

const managedAccount = { id: 'acc', name: '信用卡', debt_tracking_mode: 'managed', current_balance: 100,
  unplanned_debt: 20, unapplied_payment: 0, debt_unclassified: 0, is_archived: false }

describe('debt balance composition overview', () => {
  it('renders a segmented bar from reconciled parts without repeating principal and interest at the top', async () => {
    const { html, entry } = await renderOverview(managedAccount)
    expect(entry.balanceBreakdown.value.balance).toBe(100)
    expect(entry.balanceBreakdown.value.segmentable).toBe(true)
    expect(html).toContain('debt-balance-track')
    expect(html).toContain('debt-legend-item')
    expect(html).not.toContain('debt-caption">待还本金')
    expect(html).not.toContain('debt-caption">已入账未付利息')
    expect(html).toContain('¥60.00')
    expect(html).toContain('¥20.00')
    // Cumulative paid (¥550) is shown only as a historical line, never in the balance bar/legend.
    expect(html).toContain('（历史，不计入欠款）')
    expect(html).not.toContain('debt-overview-metrics')
    expect(html).toMatch(/width:60%/)
    expect(html).toMatch(/width:20%/)
    expect(html).not.toContain('width:550')
  })

  it('keeps raw amounts and deduction but draws no bar and announces no composition when payment is unapplied', async () => {
    const { html, entry } = await renderOverview({ ...managedAccount, unapplied_payment: 10, current_balance: 90 })
    expect(entry.balanceBreakdown.value.unapplied).toBe(10)
    expect(entry.balanceBreakdown.value.difference).toBe(0)
    expect(entry.balanceBreakdown.value.segmentable).toBe(false)
    expect(html).not.toContain('debt-balance-track')
    expect(html).not.toContain('role="img"')
    expect(entry.balanceAriaLabel.value).toBe('')
    expect(html).toContain('debt-balance-raw')
    expect(html).toContain('未分配付款（扣减）')
    expect(html).toContain('−¥10.00')
    expect(html).not.toContain('相差')
  })

  it('surfaces an anomaly with the difference while retaining the original balance', async () => {
    const { html, entry } = await renderOverview({ ...managedAccount, current_balance: 130 })
    expect(entry.balanceBreakdown.value.difference).toBe(30)
    expect(entry.balanceBreakdown.value.segmentable).toBe(false)
    expect(html).not.toContain('debt-balance-track')
    expect(html).toContain('debt-balance-raw')
    expect(html).toContain('相差 ¥30.00')
    expect(html).toContain('¥130.00')
    expect(html).toContain('已按账户原口径展示')
  })

  it('retains real figures but no composition when a part is negative', async () => {
    const { html, entry } = await renderOverview({ ...managedAccount, current_balance: 100, unplanned_debt: -5 })
    expect(entry.balanceBreakdown.value.anomalies).toContain('未归计划欠款为负')
    expect(html).toContain('未归计划欠款为负')
    expect(html).toContain('构成合计与账户欠款相差 ¥25.00')
    expect(entry.balanceBreakdown.value.segmentable).toBe(false)
    expect(html).not.toContain('debt-balance-track')
    expect(html).toContain('¥100.00')
    expect(html).toContain('已按账户原口径展示')
  })

  it('shows only the account balance and paid on a clean empty account', async () => {
    const { html, entry } = await renderOverview({ ...managedAccount, current_balance: 0, unplanned_debt: 0 }, [])
    expect(entry.balanceBreakdown.value.segmentable).toBe(true)
    expect(html).toContain('账户欠款')
    expect(html).toContain('（历史，不计入欠款）')
    expect(html).not.toContain('debt-balance-track')
    expect(html).not.toContain('debt-balance-raw')
  })
})
