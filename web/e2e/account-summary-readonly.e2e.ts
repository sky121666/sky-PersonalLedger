import { expect, test } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

for (const width of [390, 1440]) for (const theme of ['light', 'dark']) {
  test(`account summary failure stays distinct from zero and can recover ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 1000 })
    await page.addInitScript(value => localStorage.setItem('theme', value), theme)
    const errors = await financeFixture(page, 'top', { clock: false })
    let failed = true
    await page.route(/\/api\/v1\/accounts(?:\?|$)/, route => failed
      ? route.fulfill({ status: 500, json: { code: 50001, message: 'failed to summarize accounts' } })
      : route.fallback())

    await page.goto('/#/accounts')
    const overview = page.getByRole('region', { name: '全部账户资产总览' })
    const accountError = page.getByRole('alert').filter({ hasText: '账户加载失败' })
    await expect(accountError).toBeVisible()
    await expect(overview).toHaveCount(0)
    await expect(page.getByText('开始管理您的资产', { exact: true })).toHaveCount(0)
    failed = false
    await accountError.getByRole('button', { name: '重新加载账户' }).click()
    await expect(accountError).toHaveCount(0)
    await expect(overview.locator('.asset-overview-value strong')).toHaveText('6,340.00')

    failed = true
    await page.goto('/#/')
    const homeError = page.getByRole('alert').filter({ hasText: '账户资产加载失败' })
    const netAssets = page.getByRole('article', { name: '账户净值', exact: true })
    await expect(homeError).toBeVisible()
    await expect(netAssets.locator('.widget-error')).toContainText('账户资产加载失败')
    await expect(netAssets.locator('.widget-hero')).toHaveCount(0)
    failed = false
    await homeError.getByRole('button', { name: '重试', exact: true }).click()
    await expect(homeError).toHaveCount(0)
    await expect(netAssets.locator('.widget-hero')).toHaveText('6,340.00')

    failed = true
    await page.getByRole('button', { name: '刷新首页数据', exact: true }).click()
    await expect(homeError).toContainText('上次成功结果或尚未加载')
    await expect(netAssets.locator('.widget-error')).toBeVisible()
    await expect(netAssets.locator('.widget-hero')).toHaveCount(0)
    await expect(netAssets.locator('.asset-totals')).toHaveCount(0)
    await expect(page.getByRole('article', { name: '本月收支', exact: true })).toContainText('6,800.00')
    expect(await page.locator('main').evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: test.info().outputPath(`summary-failed-${width}-${theme}.png`), fullPage: true })
    failed = false
    await homeError.getByRole('button', { name: '重试', exact: true }).click()
    await expect(homeError).toHaveCount(0)
    await expect(netAssets.locator('.widget-hero')).toHaveText('6,340.00')
    expect(errors).toEqual([])
  })
}
