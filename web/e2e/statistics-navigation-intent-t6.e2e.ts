import { expect } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'

test.use({ serviceWorkers: 'block' })

for (const intent of ['pointer', 'focus'] as const) {
  test(`异步返回时顶部导航${intent}选择不被统计抢回`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const errors = await financeFixture(page, 'top', { contextRoutes: true, clock: false })
    let hold = Promise.resolve()
    let loads = 0
    await page.context().route('**/api/v1/statistics/categories**', async route => {
      if (route.request().method() !== 'GET') return route.fallback()
      loads++
      await hold
      await route.fulfill({ json: { code: 0, data: { total: 320, items: Array.from({ length: 32 }, (_, i) => ({
        category_id: `category-${i}`, category_name: `测试分类${i}`, icon: 'car',
        color: '#007aff', amount: 10, percentage: 3.125, count: 1,
      })) } } })
    })
    await page.goto('/#/statistics?month=2026-09&type=expense')
    const row = page.getByRole('link', { name: '查看测试分类25支出明细', exact: true })
    await row.scrollIntoViewIfNeeded()
    await row.click()
    await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 11_000))
    let release!: () => void
    hold = new Promise<void>(resolve => { release = resolve })
    await page.getByRole('button', { name: '返回统计', exact: true }).click()
    await expect(page.locator('.statistics-summary')).toHaveAttribute('aria-busy', 'true')
    await expect.poll(() => loads).toBe(2)
    const choice = page.locator('button[aria-label="切换到深色模式"], button[aria-label="切换到浅色模式"]').filter({ visible: true })
    if (intent === 'pointer') {
      await choice.click()
      // The theme button temporarily disables itself while saving its fixture
      // preference. Measure focus after that independent action has settled.
      await expect(choice).toHaveAttribute('aria-busy', 'false')
      await expect(choice).toBeEnabled()
    }
    else await choice.focus()
    const focused = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement
      element.dataset.t6ChosenFocus = 'true'
      return element.tagName
    })
    release()
    await expect(page.locator('.statistics-summary')).toHaveAttribute('aria-busy', 'false')
    await expect(row).not.toBeFocused()
    await expect(page.locator('[data-t6-chosen-focus]')).toBeFocused()
    expect(await page.locator('.workspace-content').evaluate(element => element.scrollTop)).toBe(0)
    if (intent === 'focus') expect(focused).toBe('BUTTON')
    expect(errors).toEqual([])
  })
}
