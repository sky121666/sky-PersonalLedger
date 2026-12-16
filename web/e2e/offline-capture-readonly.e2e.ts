import { test, expect } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

test('private browser cold start stores two identical payments offline and requires review', async ({ context, page }) => {
  test.skip(!process.env.LEDGER_WEB_E2E_DIST_DIR, 'Only built assets can register the offline entry')
  await page.setViewportSize({ width: 360, height: 760 })
  const errors = await financeFixture(page, 'rail', { clock: false, contextRoutes: true })
  const posts: string[] = []
  context.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/transactions')) posts.push('write')
  })
  await page.goto('/#/settings')
  const toggle = page.getByRole('button', { name: '在此设备开启', exact: true })
  await toggle.click()
  const link = page.getByRole('link', { name: '打开离线记账' })
  await expect(link).toBeVisible({ timeout: 22000 })
  const address = new URL((await link.getAttribute('href'))!, page.url()).href
  await page.close()

  // No route handler may serve the offline shell: only the registered worker can.
  await context.unrouteAll({ behavior: 'wait' })
  await context.setOffline(true)
  const offline = await context.newPage()
  await offline.goto(address)
  await expect(offline.getByRole('heading', { name: '离线记账' })).toBeVisible()
  await offline.getByLabel('账户').selectOption('bank')
  await offline.getByLabel('分类').selectOption('food')
  for (const index of [1, 2]) {
    await offline.getByLabel('金额（元）').fill('28.30')
    await offline.getByRole('button', { name: '暂存这一笔' }).click()
    await expect(offline.getByRole('status')).toContainText('已暂存 ' + index + ' 笔')
  }
  await expect(offline.getByRole('link', { name: '回主站核对' })).toHaveAttribute('href', '/#/transactions')
  await offline.close()
  const main = await context.newPage()
  const resumedErrors = await financeFixture(main, 'rail', { clock: false, contextRoutes: true })
  await context.setOffline(false)
  await main.goto('/#/transactions')
  await expect(main.getByText('2 笔待核对')).toBeVisible()
  expect([...errors, ...resumedErrors, ...posts]).toEqual([])
})
