import type { Page } from '@playwright/test'
import { installBuiltAssets } from '../builtAssets'
import { isApplicationApi } from '../../scripts/loading-contract.mjs'

// Exercise the real app on the existing origin. All API traffic is intercepted;
// unexpected writes fail rather than reaching the running ledger.
export async function financeFixture(page: Page, mode = 'rail', options: { clock?: boolean; contextRoutes?: boolean; navigation?: boolean } = {}) {
  const routing = options.contextRoutes ? page.context() : page
  await installBuiltAssets(routing)
  if (options.clock !== false) await page.clock.install({ time: new Date('2026-10-28T04:00:00Z') })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  if (options.navigation !== false) await page.addInitScript(mode => {
    const key = 'personal-ledger:workspace:%2Fapi%2Fv1:928:navigation'
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      version: 1, revision: 'finance-theme-fixture',
      value: { mode, pinned: ['home', 'transactions', 'statistics', 'budgets', 'reminders', 'family', 'ai'] },
    }))
  }, mode)
  const member = { id: 'member', name: '家人', relationship: '家庭成员', avatar: '', color: '#007aff', sort_order: 0, is_enabled: true, is_default: true }
  const category = { id: 'food', name: '餐饮', type: 'expense', icon: 'utensils', color: '#007aff', sort_order: 0 }
  const account = { id: 'bank', name: '日常银行卡', type: 'bank_card', icon: '', color: '#007aff', current_balance: 8800, initial_balance: 8800, total_paid: 0, sort_order: 0, is_archived: false, debt_tracking_mode: 'legacy' }
  const card = { ...account, id: 'card', name: '家庭信用卡', type: 'credit', current_balance: 2460, debt_tracking_mode: 'managed', debt_unclassified: 0, unplanned_debt: 400, unapplied_payment: 0 }
  const transaction = { id: 'transaction', type: 'expense', amount: 120, account_id: account.id, account, category_id: category.id, category, transaction_date: '2026-10-28T12:00:00+08:00', remark: '家庭采购', source: 'manual', tags: '[]', attachments: '', member_id: member.id, edit_version: 'fixture-transaction-version-1' }
  const totalBudget = { id: 'total', category_id: null, amount: 6000, period: 'monthly', alert_threshold: 80, is_active: true, spent: 1200, remaining: 4800, percentage: 20, scope_basis: 'current_settings_trial', latest_revision: 0 }
  const provider = { id: 'provider', name: '演示分析服务', provider_type: 'openai_compatible', base_url: 'https://example.invalid/v1', model: 'fixture', enabled: true, created_at: '', updated_at: '' }
  const report = {
    id: 'report', report_type: 'monthly', status: 'completed', period_start: '2026-10-01', period_end: '2026-10-28',
    provider_id: provider.id, provider_name: provider.name, model: provider.model, prompt_version: 'personal-ledger-v5-masked',
    content_json: JSON.stringify({ title: '十月收支回顾', summary: '本月结余稳定，留意家庭餐饮支出。', suggestions: ['查看餐饮明细，结合预算安排采购。'] }),
    snapshot_json: JSON.stringify({ currency: 'CNY', income_total: 8000, expense_total: 1200, net_cashflow: 6800, top_expense_categories: [{ name: '餐饮', amount: 1200 }], budget: { period_start: '2026-10-01', period_end: '2026-10-28', settings_basis: 'current_budget_settings', spent: 1200, remaining: 4800, monthly_budget: 6000, used_percent: 20 }, family_members: [], account_changes: [] }),
    created_at: '2026-10-28T04:00:00Z', updated_at: '2026-10-28T04:00:00Z',
  }
  await routing.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url())
    if (!isApplicationApi(url.href, process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550')) return route.fallback()
    const path = url.pathname.replace('/api/v1', '')
    let data: unknown
    if (path === '/auth/refresh') data = { access_token: 'browser-fixture-only', expires_in: 3600 }
    else if (route.request().method() !== 'GET') {
      await route.abort()
      throw new Error(`Unexpected mutation: ${path}`)
    } else if (path === '/auth/status') data = { initialized: true }
    else if (path === '/auth/profile') data = { id: 928, username: 'Finance theme fixture', nickname: '', avatar: '', bio: '' }
    else if (path === '/accounts') data = { list: [account, card], total_assets: 8800, total_liabilities: 2460, net_assets: 6340 }
    else if (path === '/net-worth') data = {
      contract_version: 1, scope: 'current_confirmed_financial', as_of: '2026-10-28T04:00:00Z',
      account_assets: 8800, account_liabilities: 2460, account_net_assets: 6340,
      confirmed_receivable: 0, confirmed_payable: 0, confirmed_net_worth: 6340,
      extended_net_worth: 6340, coverage: 'complete', pending_count: 0, account_component_count: 1,
      candidates: [], representation_targets: [
        { source_type: 'account', source_id: account.id, title: account.name, side: 'asset', amount: 8800, revision: 'a'.repeat(64) },
        { source_type: 'account', source_id: card.id, title: card.name, side: 'liability', amount: 2460, revision: 'b'.repeat(64) },
      ],
    }
    else if (path.startsWith('/account-logs')) data = { list: [], total: 0, page: 1, page_size: 20 }
    else if (path === '/categories') data = { list: [category, { ...category, id: 'travel', name: '交通', icon: 'car', sort_order: 1 }] }
    else if (path === '/tags' || path === '/templates' || path === '/reminders' || path === '/debt/operations') data = []
    else if (path === '/transactions') data = { list: [transaction], total: 1, page: 1, page_size: 20 }
    else if (path === '/transactions/transaction') data = transaction
    else if (path === '/statistics/overview') data = { income: 8000, expense: 1200, balance: 6800, income_change: 2, expense_change: 3, daily_average: 42.86, transaction_count: 10 }
    else if (path === '/statistics/categories') data = { total: 1200, items: [{ category_id: category.id, category_name: category.name, icon: category.icon, color: category.color, amount: 1200, percentage: 100, count: 10 }] }
    else if (path === '/statistics/trend') data = { total_income: 8000, total_expense: 1200, items: [{ date: `${url.searchParams.get('month') || '2026-10'}-10`, income: 8000, expense: 1200, balance: 6800 }] }
    else if (path === '/family/members') data = [member]
    else if (path === '/family/summary' || path === '/family/statistics') data = { month: url.searchParams.get('month') || '2026-10', total_expense: 1200, members: [{ member_id: member.id, name: member.name, relationship: member.relationship, color: member.color, expense_total: 1000, count: 8, categories: [{ category_id: category.id, name: category.name, color: category.color, amount: 1000, count: 8 }] }] }
    else if (path === '/budgets') data = {
      total_budget: totalBudget,
      category_budgets: [{ ...totalBudget, id: 'food-budget', category_id: category.id, category_name: category.name, amount: 2000, spent: 1200, remaining: 800, percentage: 60 }],
      member_budgets: [],
      metadata: {
        contract_version: 1, month: url.searchParams.get('month') || '2026-10',
        current_month: '2026-10', next_month: '2026-11', month_timezone: 'Asia/Shanghai',
        month_utc_offset_seconds: 28800, month_timezone_basis: 'server_local', unknown_scope_count: 0,
      },
    }
    else if (path === '/budgets/summary') data = { total_amount: 6000, total_spent: 1200, percentage: 20, daily_available: 1600, days_remaining: 3, over_budget_categories: [] }
    else if (path === '/debt/capabilities') data = { contract_version: 1, multiple_plans: true, explicit_allocation: true, reversal: true, managed_accounts: 'available', external_cash_interest: false, operation_history: true }
    else if (path === '/debt/plans') data = [{ id: 'plan', account_id: card.id, name: '家电分期', original_principal: 2400, opening_principal: 2400, principal_balance: 2000, interest_balance: 60, estimated_interest: null, principal_paid: 400, interest_paid: 20, status: 'active', version: 1, created_at: '2026-10-01T12:00:00+08:00' }]
    else if (path === '/debt/summary') data = { total_debt: 0, total_paid: 0, total_principal: 0, progress: 0, active_loans: 0, paid_off_loans: 0, next_payment_day: 0, next_payment_name: '', days_until_next: 0 }
    else if (path === '/lendings/summary') data = { total_receivable: 0, total_payable: 0, net_lending: 0, active_lend_count: 0, active_borrow_count: 0 }
    else if (path === '/inventory') data = {
      categories: [
        { id: 'food', name: '食品', parent_id: null, kind: 'food', appearance: null, sort_order: 0, archived: false, version: 1 },
        { id: 'dairy', name: '奶制品', parent_id: 'food', kind: 'food', appearance: null, sort_order: 0, archived: false, version: 1 },
      ],
      items: [{
        id: 'milk', name: '鲜牛奶', spec: '250毫升', category_id: 'dairy', appearance: null, archived: false, version: 1, barcode: '', need_restock: false, created_at: '', updated_at: '',
        batches: [{ id: 'milk-batch', item_id: 'milk', location: '冰箱冷藏', status: 'have', expires_on: '2026-10-30', quantity: null, unit: '', opened_on: '', confirmed_on: '2026-10-28', version: 1 }],
      }],
    }
    else if (path === '/ai/providers') data = [provider]
    else if (path === '/ai/reports') data = [report]
    else throw new Error(`Missing read fixture: ${path}`)
    await route.fulfill({ json: { code: 0, data } })
  })
  return errors
}

