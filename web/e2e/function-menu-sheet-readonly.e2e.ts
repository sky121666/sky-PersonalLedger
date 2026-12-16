import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

const sizes = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'short-phone', width: 320, height: 568 },
  { name: 'ipad', width: 834, height: 1194 },
  { name: 'desktop', width: 1440, height: 900 },
]
const more = (page: Page) => page.getByRole('button', { name: /^(打开更多导航|更多导航)$/ })
const menu = (page: Page) => page.getByRole('region', { name: '更多功能', exact: true })

for (const size of sizes) for (const theme of ['light', 'dark'] as const) {
  test(`all functions visibility geometry and close focus ${size.name} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize(size)
    await page.emulateMedia({ colorScheme: theme })
    const errors = await financeFixture(page, 'top', { clock: false })
    await page.goto('/#/accounts')
    const trigger = more(page), bottom = page.locator('.workspace-mobile-nav')
    const content = page.locator('main.workspace-content')
    const before = await content.boundingBox()
    if (size.width < 768) {
      const nav = await bottom.boundingBox()
      expect(before!.y + before!.height).toBeLessThanOrEqual(nav!.y + 1)
      expect(nav!.y + nav!.height).toBeCloseTo(size.height - 10, 0)
    }
    await trigger.click()
    await expect(menu(page)).toBeVisible()
    if (size.width < 768) {
      await expect(bottom).toBeHidden()
      expect(await content.boundingBox()).toEqual(before)
      const bounds = await menu(page).boundingBox()
      expect(Math.abs(bounds!.y + bounds!.height - size.height)).toBeLessThanOrEqual(1)
    } else await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible()
    await expect(menu(page).getByRole('link', { name: '账户', exact: true })).toHaveAttribute('aria-current', 'page')
    await menu(page).getByRole('link', { name: '设置', exact: true }).scrollIntoViewIfNeeded()
    await expect(menu(page).getByRole('link', { name: '设置', exact: true })).toBeInViewport()
    expect(await menu(page).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: info.outputPath('all-functions.png') })
    await menu(page).getByRole('button', { name: '关闭更多导航', exact: true }).click()
    await expect(menu(page)).toHaveCount(0)
    await expect(trigger).toBeFocused()
    if (size.width < 768) await expect(bottom).toBeVisible()
    await trigger.click(); await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await trigger.click(); await page.locator('.workspace-function-backdrop').click({ position: { x: 4, y: 4 } })
    await expect(trigger).toBeFocused()
    await trigger.click(); await menu(page).getByRole('link', { name: '账户', exact: true }).click()
    await expect(menu(page)).toHaveCount(0)
    await expect(trigger).toBeFocused()
    expect(errors).toEqual([])
  })
}

for (const width of [834, 1440]) test(`sidebar menu retains its placement and restores focus ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1000 })
  await financeFixture(page, 'rail', { clock: false })
  await page.goto('/#/accounts')
  await more(page).click()
  const box = await menu(page).boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(72)
  await page.keyboard.press('Escape')
  await expect(more(page)).toBeFocused()
})

test('mobile menu survives viewport shrink and returns focus after changing breakpoints', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await financeFixture(page, 'top', { clock: false })
  await page.goto('/#/accounts')
  await more(page).click()
  await page.setViewportSize({ width: 390, height: 568 })
  await expect(menu(page)).toBeVisible()
  const box = await menu(page).boundingBox()
  expect(box!.y).toBeGreaterThanOrEqual(64)
  expect(box!.y + box!.height).toBeLessThanOrEqual(568)
  await page.setViewportSize({ width: 834, height: 1000 })
  await expect(menu(page)).toHaveCount(0)
  await expect(more(page)).toBeFocused()
})

// Opt-in CDP check: run with LEDGER_NATIVE_SAFE_AREA=1 and --project=chromium.
if (process.env.LEDGER_NATIVE_SAFE_AREA === '1') test('menu respects a nonzero device safe area', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 24, bottom: 34 } })
  await financeFixture(page, 'top', { clock: false })
  await page.goto('/#/accounts')
  const dock = page.locator('.workspace-mobile-nav')
  await expect(dock).toBeVisible()
  const bounds = (await dock.boundingBox())!
  expect(bounds.y + bounds.height).toBeCloseTo(844 - 34, 0)
  await more(page).click()
  await expect(menu(page)).toHaveCSS('padding-bottom', '34px')
  const list = menu(page).locator('.workspace-function-scroll')
  // A standard phone can show the first group and the last action together.
  expect(await list.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
  const settings = menu(page).getByRole('link', { name: '设置', exact: true })
  await settings.scrollIntoViewIfNeeded()
  await expect(list.getByRole('heading').first()).toBeInViewport({ ratio: 1 })
  const box = await settings.boundingBox()
  expect(box!.y + box!.height).toBeLessThanOrEqual(844 - 34)
  await page.screenshot({ path: info.outputPath('safe-area-34.png') })
  await page.keyboard.press('Escape')
  await expect(more(page)).toBeFocused()
})
