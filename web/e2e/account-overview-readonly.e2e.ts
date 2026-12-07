import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

const bank = { id: 'bank', name: '日常银行卡', type: 'bank_card', initial_balance: 0, current_balance: 14600.5, is_archived: false }
const credit = { ...bank, id: 'credit', name: '家庭信用卡', type: 'credit', current_balance: 4280 }
const format = (value: number) => value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

async function verifyOverview(page: Page, assets: number, debt: number) {
  const overview = page.getByRole('region', { name: '全部账户资产总览' })
  await expect(overview).toBeVisible()
    await expect(overview.getByRole('heading', { name: '账户净值', exact: true })).toBeVisible()
  await expect(overview.locator('.asset-overview-value strong')).toHaveText(format(assets - debt))
  for (const [label, value] of [['总资产', assets], ['总负债', debt]] as const) {
    const metric = overview.locator('.overview-metric').filter({ hasText: label })
    await expect(metric.locator('dt')).toBeVisible()
    await expect(metric.locator('dd')).toHaveText(`¥${format(value)}`)
    const [track, bar] = await Promise.all([metric.locator('.overview-track').boundingBox(), metric.locator('.overview-track span').boundingBox()])
    const ratio = Math.max(assets, debt) > 0 ? Math.max(0, value) / Math.max(assets, debt) : 0
    expect(Math.abs(bar!.width - track!.width * ratio)).toBeLessThan(1)
  }
  // Amounts stay fully available; no hidden mobile totals, clipping or horizontal scrolling.
  for (const node of await overview.locator('strong, dd').all()) {
    await expect(node).toBeVisible()
    expect(await node.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
    // Large balances must remain a whole number, rather than wrapping mid-digit.
    expect(await node.evaluate(e => e.getBoundingClientRect().height - parseFloat(getComputedStyle(e).lineHeight))).toBeLessThanOrEqual(1)
  }
  expect(await page.locator('main').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
}

for (const [width, theme] of [[320, 'light'], [390, 'dark'], [873, 'light'], [1440, 'dark']] as const) {
  test(`asset overview keeps totals visible without displacing the ledger ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 1000 })
    const errors = await financeFixture(page, 'top', { clock: false })
    await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
    await page.route(/\/api\/v1\/accounts(?:\?|$)/, r => r.fulfill({ json: { code: 0, data: { list: [bank, credit], total_assets: 38340.5, total_liabilities: 4280 } } }))
    await page.route('**/api/v1/account-logs/account/**', r => r.fulfill({ json: { code: 0, data: { list: [{ id: 'log', account_id: 'bank', type: 'expense', balance_before: 14659.4, balance_after: 14600.5, created_at: '2026-10-29T12:00:00+08:00' }], total: 1 } } }))
    await page.goto('/#/accounts')
    await verifyOverview(page, 38340.5, 4280)
    const firstRow = page.locator('.ledger-row summary').first()
    await expect(firstRow).toBeVisible()
    if (width < 600) expect((await firstRow.boundingBox())!.y).toBeLessThan(760)
    await page.screenshot({ path: test.info().outputPath(`overview-${width}-${theme}.png`), fullPage: true })
    expect(errors).toEqual([])
  })
}

for (const [width, theme] of [[320, 'dark'], [1440, 'light']] as const) {
  test(`negative zero and long amounts remain accurate and readable ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = await financeFixture(page, 'top', { clock: false })
    await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
    let amounts = [2600, 4280]
    await page.route(/\/api\/v1\/accounts(?:\?|$)/, r => r.fulfill({ json: { code: 0, data: { list: [bank, credit], total_assets: amounts[0], total_liabilities: amounts[1] } } }))
    for (const [index, pair] of [[2600, 4280], [0, 0], [987654321098.12, 654321098765.98]].entries()) {
      amounts = pair
      await page.goto(`/?overview=${index}#/accounts`)
      await verifyOverview(page, pair[0]!, pair[1]!)
    }
    await page.screenshot({ path: test.info().outputPath(`overview-long-${width}-${theme}.png`), fullPage: true })
    expect(errors).toEqual([])
  })
}

for (const width of [390, 1440]) {
  test(`account switching and theme changes preserve all-account totals ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = await financeFixture(page, 'top', { clock: false })
    await page.addInitScript(() => localStorage.setItem('theme', 'system'))
    await page.emulateMedia({ colorScheme: 'light' })
    await page.route(/\/api\/v1\/accounts(?:\?|$)/, r => r.fulfill({ json: { code: 0, data: { list: [bank, credit, { ...bank, id: 'archived', name: '归档储蓄', is_archived: true }], total_assets: 38340.5, total_liabilities: 4280 } } }))
    await page.goto('/#/accounts')
    await verifyOverview(page, 38340.5, 4280)
    await expect(page.getByText('含已归档账户', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: /^切换账户，当前/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: '选择账户 家庭信用卡', exact: true }).click()
    await expect(page.locator('.wallet-side .account-card')).toContainText('当前欠款')
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(page.locator('html')).toHaveClass(/dark/)
    await verifyOverview(page, 38340.5, 4280)
    await page.getByRole('button', { name: '显示归档账户', exact: true }).click()
    await expect(page.locator('.wallet-side .account-card')).toContainText('归档储蓄')
    await verifyOverview(page, 38340.5, 4280)
    expect(errors).toEqual([])
  })
}
