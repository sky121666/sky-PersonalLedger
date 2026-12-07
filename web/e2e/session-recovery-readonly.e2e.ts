import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

async function setup(page: Page, width: number, theme: string) {
  await page.setViewportSize({ width, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: theme as 'light' | 'dark' })
  await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
  return financeFixture(page, 'top', { clock: false })
}

for (const [width, theme] of [[390, 'dark'], [1440, 'light']] as const) {
  test(`a temporary status failure retains the recovery destination at ${width}`, async ({ page }) => {
    const errors = await setup(page, width, theme)
    let checks = 0
    await page.route('**/api/v1/auth/status', route => {
      checks++
      return checks === 1
        ? route.fulfill({ status: 503, json: { message: 'Synthetic status outage' } })
        : route.fallback()
    })
    await page.goto('/#/statistics?month=2026-09&type=income')
    const retry = page.getByRole('button', { name: '重试连接', exact: true })
    await expect(retry).toBeVisible()
    expect(checks).toBe(1)
    await retry.click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('统计分析')
    await expect(page).toHaveURL(/statistics\?month=2026-09&type=income$/)
    expect(checks).toBe(2)
    expect(errors).toEqual([])
  })

  test(`cold-start 503 offers recovery and keeps the intended page at ${width}`, async ({ page }, info) => {
    const errors = await setup(page, width, theme)
    let unavailable = true
    let refreshes = 0
    await page.route('**/api/v1/auth/refresh', route => {
      expect(route.request().method()).toBe('POST')
      refreshes++
      return route.fulfill(unavailable
        ? { status: 503, json: { code: 50302, message: 'Synthetic temporary outage' } }
        : { json: { code: 0, data: { access_token: 'recovered-bootstrap', expires_in: 900 } } })
    })
    await page.goto('/#/statistics?month=2026-09&type=income')
    const retry = page.getByRole('button', { name: '重试连接', exact: true })
    await expect(retry).toBeVisible()
    await expect(page.getByText('登录已过期，请重新登录', { exact: true })).toHaveCount(0)
    expect(refreshes).toBe(1)
    await retry.click()
    await expect(retry).toBeEnabled()
    expect(refreshes).toBe(2)
    await page.screenshot({ path: info.outputPath(`bootstrap-unavailable-${width}.png`) })
    unavailable = false
    await retry.click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('统计分析')
    await expect(page).toHaveURL(/statistics\?month=2026-09&type=income$/)
    await expect(page.locator('.statistics-summary')).toContainText('1,200.00')
    expect(refreshes).toBe(3)
    expect(errors).toEqual([])
  })

  test(`in-session 503 preserves the page and recovers on explicit retry at ${width}`, async ({ page }, info) => {
    const errors = await setup(page, width, theme)
    let refreshes = 0
    let expired = false
    let unavailable = true
    let rejectedReads = 0
    let recoveredReads = 0
    await page.route('**/api/v1/**', route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/v1/auth/refresh') {
        refreshes++
        return route.fulfill(refreshes > 1 && unavailable
          ? { status: 503, json: { message: 'Synthetic temporary outage' } }
          : { json: { code: 0, data: { access_token: `synthetic-access-${refreshes}`, expires_in: 900 } } })
      }
      if (path === '/api/v1/transactions' && expired && route.request().headers().authorization !== 'Bearer synthetic-access-4') {
        expect(route.request().method()).toBe('GET')
        rejectedReads++
        return route.fulfill({ status: 401, json: { code: 40102, message: 'Synthetic expired access' } })
      }
      if (path === '/api/v1/transactions' && expired) recoveredReads++
      return route.fallback()
    })
    await page.goto('/#/transactions')
    await expect(page.locator('.transaction-row')).toHaveCount(1)
    expired = true
    const search = page.getByRole('searchbox', { name: '搜索', exact: true })
    await search.fill('家庭')
    const failure = page.getByRole('alert').filter({ hasText: '登录续期暂时不可用' })
    const retry = page.getByRole('button', { name: '重新加载交易', exact: true })
    await expect(failure).toBeVisible()
    await expect(search).toHaveValue('家庭')
    await expect(page).toHaveURL(/transactions\?keyword=/)
    await expect(page.getByText('登录已过期，请重新登录', { exact: true })).toHaveCount(0)
    await retry.click()
    await expect.poll(() => refreshes).toBe(3)
    await expect(retry).toBeEnabled()
    await page.screenshot({ path: info.outputPath(`session-unavailable-${width}.png`) })
    unavailable = false
    await retry.click()
    await expect.poll(() => refreshes).toBe(4)
    await expect.poll(() => recoveredReads).toBe(1)
    await expect(page.locator('.transaction-row')).toHaveCount(1)
    await expect(page.getByRole('status').filter({ hasText: '正在更新' })).toHaveCount(0)
    await expect(failure).toHaveCount(0)
    await expect(search).toHaveValue('家庭')
    expect(rejectedReads).toBe(3)
    await expect(page.getByText('登录已过期，请重新登录', { exact: true })).toHaveCount(0)
    await page.screenshot({ path: info.outputPath(`session-recovered-${width}.png`) })
    expect(errors).toEqual([])
  })
}
