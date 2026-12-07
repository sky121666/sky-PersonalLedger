import { expect, test } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

for (const width of [390, 1440]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`unknown monthly allowances remain explicit across home family and AI ${width} ${theme}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 })
      await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
      const errors = await financeFixture(page)
      await page.route('**/api/v1/budgets/summary', route => route.fulfill({ json: {
        code: 0, data: {
          total_amount: null, total_spent: 120, percentage: null, daily_available: null,
          days_remaining: 3, scope_basis: 'unknown', over_budget_categories: [],
        },
      } }))
      await page.route('**/api/v1/budgets?*', route => route.fulfill({ json: {
        code: 0, data: {
          total_budget: null, category_budgets: [],
          member_budgets: [
            { id: 'member-total', member_id: 'member', category_id: null, scope_basis: 'unknown', amount: null, spent: 80, percentage: null, is_active: false },
            { id: 'member-food', member_id: 'member', category_id: 'food', category_name: '餐饮', scope_basis: 'recorded', amount: 120, spent: 80, percentage: 66, is_active: true },
          ],
        },
      } }))
      let reportBudget: Record<string, unknown> = {
        monthly_budget: null, spent: 120, remaining: null, used_percent: null,
        settings_basis: 'unknown', period_start: '2026-10-01', period_end: '2026-10-28',
        member_budgets: [], over_budget_categories: [],
      }
      await page.route('**/api/v1/ai/reports', route => route.fulfill({ json: {
        code: 0, data: [{
          id: 'report', report_type: 'monthly', status: 'completed',
          period_start: '2026-10-01', period_end: '2026-10-28',
          provider_id: 'provider', provider_name: '合成服务', model: 'fixture',
          prompt_version: 'personal-ledger-v5-masked',
          content_json: '{"summary":"合成报告，不调用模型。"}',
          snapshot_json: JSON.stringify({
            currency: 'CNY', income_total: 1000, expense_total: 120, net_cashflow: 880,
            budget: reportBudget,
            top_expense_categories: [], family_members: [], account_changes: [],
          }),
          created_at: '2026-10-28T04:00:00Z', updated_at: '2026-10-28T04:00:00Z',
        }],
      } }))

      await page.goto('/#/')
      const widget = page.locator('.home-widget-budget')
      await expect(widget).toBeVisible()
      await expect(widget).toContainText('本月额度未记录')
      await expect(widget).toContainText('已用 120.00')
      await expect(widget.getByRole('progressbar')).toHaveCount(0)
      await page.screenshot({ path: info.outputPath('home-unknown.png'), fullPage: true })

      await page.goto('/#/family')
      await expect(page.getByRole('heading', { name: '家庭', level: 1, exact: true })).toBeVisible()
      await expect(page.getByText('1 项额度未记录，不计算总使用率。')).toBeVisible()
      await expect(page.getByText('已用 ¥80.00 / ¥120.00', { exact: true })).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath('family-unknown.png'), fullPage: true })

      await page.goto('/#/ai')
      const report = page.getByTestId('ai-report-document')
      await expect(report).toBeVisible()
      await expect(report).toContainText('本月额度未记录')
      await expect(report).not.toContainText('未设总预算')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath('ai-unknown.png'), fullPage: true })

      reportBudget = {
        ...reportBudget, settings_basis: 'recorded', monthly_budget: 500, remaining: 380, used_percent: 24,
        revision: 2, effective_month: '2026-10',
        member_budgets: [{
          member_name: '合成成员', amount: 200, spent: 120, remaining: 80, percentage: 60,
          settings_basis: 'recorded', revision: 3, effective_month: '2026-09',
        }],
        over_budget_categories: [{
          name: '合成餐饮', amount: 100, spent: 120, percentage: 120,
          settings_basis: 'current_settings_trial', revision: 0, effective_month: '',
        }],
      }
      await page.reload()
      await expect(report).toContainText('2026-10 生效 · 版本 2')
      await report.getByText('本次使用的数据', { exact: true }).click()
      await report.getByText('分类预算监控', { exact: true }).click()
      await expect(report.getByText('当前设置试算，不代表历史额度', { exact: true })).toBeVisible()
      await report.getByText('成员预算明细', { exact: true }).click()
      await expect(report.getByText(/2026-09 生效 · 版本 3/)).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath('ai-mixed-basis.png'), fullPage: true })
      expect(errors).toEqual([])
    })
  }
}
