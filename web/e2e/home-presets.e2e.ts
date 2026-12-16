import { expect, test } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

for (const width of [390, 1280]) {
  test(`账号首页布局在刷新后生效，保留切换入口 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = await financeFixture(page, 'top')
    await page.route('**/api/v1/statistics/trend**', route => route.fulfill({
      json: { code: 0, data: { total_income: 0, total_expense: 120, items: [{ date: '2026-10-28', expense: 120, income: 0, balance: -120 }] } },
    }))
    let preset = 'overview'
    const profile = () => ({ id: 928, username: 'Fixture', nickname: '', avatar: '', email: '', bio: '', created_at: '2026-09-01', home_preset: preset })
    const writes: unknown[] = []
    await page.route('**/api/v1/auth/profile', async route => {
      expect(route.request().method()).toBe('GET')
      await route.fulfill({ json: { code: 0, data: profile() } })
    })
    await page.route('**/api/v1/auth/home-preset', async route => {
      expect(route.request().method()).toBe('PUT')
      const value = route.request().postDataJSON()
      writes.push(value)
      preset = value.home_preset
      await route.fulfill({ json: { code: 0, data: profile() } })
    })
    for (const [name, key, first] of [
      ['预算优先', 'budget', 'budget'],
      ['交易优先', 'transactions', 'transactions'],
      ['收支概览', 'overview', 'monthly-flow'],
    ] as const) {
      await page.goto('/#/appearance')
      const choice = page.getByRole('button', { name, exact: true })
      await choice.click()
      await expect(choice).toHaveAttribute('aria-pressed', 'true')
      await page.goto('/#/')
      const widgets = page.getByRole('region', { name: '首页小组件' }).locator('[data-widget-id]')
      await expect(widgets.first()).toHaveAttribute('data-widget-id', first)
      await page.reload()
      await expect(widgets.first()).toHaveAttribute('data-widget-id', first)
      if (key !== 'overview') await expect(widgets.first()).toHaveAttribute('data-widget-size', 'large')
      if (key === 'transactions') await expect(page.getByLabel('近 7 天支出', { exact: true })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    }
    expect(writes).toEqual([{ home_preset: 'budget' }, { home_preset: 'transactions' }, { home_preset: 'overview' }])
    expect(errors).toEqual([])
  })
}
