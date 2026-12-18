import { expect } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'

test.use({ serviceWorkers: 'block' })

for (const size of ['small', 'medium', 'large'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`budget trial identity survives failed refresh without clipping: ${size} ${theme}`, async ({ page }) => {
      const errors = await financeFixture(page, 'top', { contextRoutes: true, clock: false })
      await page.setViewportSize({ width: theme === 'light' ? 320 : 1440, height: 1000 })
      await page.addInitScript(({ size, theme }) => {
        localStorage.setItem('theme', theme)
        localStorage.setItem('personal-ledger:workspace:%2Fapi%2Fv1:928:home', JSON.stringify({
          version: 1, revision: 'number-trust-fixture', value: {
            widgets: [{ id: 'budget', kind: 'budget', config: {}, sizes: { desktop: size, mobile: size } }],
            orders: { desktop: ['budget'], mobile: ['budget'] },
          },
        }))
      }, { size, theme })
      let failed = false
      await page.context().route('**/api/v1/budgets/summary*', route => {
        expect(route.request().method()).toBe('GET')
        return failed
          ? route.fulfill({ status: 503, json: { code: 503, message: '预算读取失败' } })
          : route.fulfill({ json: { code: 0, data: {
            total_amount: 4000, total_spent: 120, percentage: 3, daily_available: 100,
            days_remaining: 12, over_budget_categories: [], scope_basis: 'current_settings_trial',
          } } })
      })
      await page.goto('/#/')
      const widget = page.locator('.home-widget-budget')
      await expect(widget).toContainText('试算 · 按当前设置')
      await expect(widget).toContainText('剩余 3,880.00')
      await expect(widget.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '3')
      const before = await page.evaluate(() => ({ ...localStorage }))
      failed = true
      await page.getByRole('button', { name: '刷新首页数据', exact: true }).click()
      await expect(widget.locator('.widget-error')).toBeVisible()
      await expect(widget.locator('.widget-error')).toContainText('上次已用 3%')
      await expect(widget).toContainText('试算 · 按当前设置')
      await expect(widget.locator('.widget-badge')).toHaveText('还剩 12 天')
      expect(await widget.evaluate(element => {
        const body = element.querySelector('.home-widget-body')!
        return body.scrollHeight <= body.clientHeight + 1 && element.scrollWidth <= element.clientWidth + 1
      })).toBe(true)
      failed = false
      await page.getByRole('button', { name: '刷新首页数据', exact: true }).click()
      await expect(widget.locator('.widget-error')).toHaveCount(0)
      await expect(widget).toContainText('剩余 3,880.00')
      expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(before)
      expect(errors).toEqual([])
    })
  }
}
