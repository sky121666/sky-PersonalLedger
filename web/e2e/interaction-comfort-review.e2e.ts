import { expect } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'

test.use({ serviceWorkers: 'block' })
test.beforeEach(async ({ page }) => {
  // Settings imports this Vite asset for its version label; business traffic
  // still goes through the isolated fixture's network fence.
  const origin = new URL(process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550').origin
  await page.route(`${origin}/package.json?import`, route => route.continue())
})

for (const width of [320, 1440]) test(`登录控件可触达且减少动态不残留位移 ${width}`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await financeFixture(page, 'top', { clock: false })
  await page.route('**/api/v1/auth/refresh', route => route.fulfill({ status: 401, json: { code: 40101, message: '测试未登录' } }))
  await page.goto('/#/login')
  const toggle = page.getByRole('button', { name: '显示密码', exact: true })
  await expect(toggle).toBeVisible()
  const bounds = (await toggle.boundingBox())!
  expect.soft(bounds.width, '显隐按钮触控宽度').toBeGreaterThanOrEqual(44)
  expect.soft(bounds.height, '显隐按钮触控高度').toBeGreaterThanOrEqual(44)
  await page.getByLabel('密码', { exact: true }).fill('fixture-password')
  await toggle.click()
  await expect(page.getByLabel('密码', { exact: true })).toHaveAttribute('type', 'text')
  await expect(page.getByLabel('密码', { exact: true })).toHaveValue('fixture-password')
  const unlock = page.getByRole('button', { name: '解锁', exact: true })
  await unlock.hover()
  await expect.poll(() => unlock.locator('svg').evaluate(element => element.getAnimations().filter(a => a.playState === 'running').length)).toBe(0)
  const transform = await unlock.locator('svg').evaluate(element => {
    const style = getComputedStyle(element)
    return { transform: style.transform, translate: style.translate }
  })
  expect.soft(transform).toEqual({ transform: 'none', translate: 'none' })
  await page.screenshot({ path: info.outputPath('login.png') })
})

test('登录等待提供真实状态且失败后可重新输入', async ({ page }) => {
  await financeFixture(page, 'top', { clock: false })
  await page.route('**/api/v1/auth/refresh', route => route.fulfill({ status: 401, json: { code: 40101, message: '测试未登录' } }))
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/v1/auth/login', async route => { await gate; await route.fulfill({ status: 401, json: { code: 40101, message: '测试密码不匹配' } }) })
  await page.goto('/#/login')
  await page.getByLabel('密码', { exact: true }).fill('fixture-password')
  await page.getByRole('button', { name: '解锁', exact: true }).click()
  const waiting = page.getByRole('button', { name: '验证中...', exact: true })
  await expect(waiting).toBeDisabled()
  try { await expect(waiting).toHaveAttribute('aria-busy', 'true') } finally { release() }
  await expect(page.getByRole('button', { name: '解锁', exact: true })).toBeEnabled()
  await expect(page.getByLabel('密码', { exact: true })).toHaveValue('')
  await page.getByLabel('密码', { exact: true }).fill('fixture-retry')
})

test('减少动态时设置行和物品行不产生装饰位移', async ({ page }) => {
  await financeFixture(page, 'top', { clock: false })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/#/settings')
  const row = page.locator('.settings-row').first()
  await row.hover()
  expect.soft(await row.locator('div').first().evaluate(element => getComputedStyle(element).scale)).toBe('none')
  await page.goto('/#/inventory')
  const item = page.locator('.inventory-row-button').first()
  await item.hover()
  expect.soft(await item.locator(':scope > svg').evaluate(element => getComputedStyle(element).transform)).toBe('none')
})

test.describe('触屏导航', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
  test('打开并关闭更多后不会保留鼠标悬停背景', async ({ page }) => {
    await financeFixture(page, 'top', { clock: false })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/#/')
    const more = page.getByRole('button', { name: '更多导航', exact: true })
    const color = () => more.evaluate(element => getComputedStyle(element).backgroundColor)
    await expect(more).toBeVisible()
    const before = await color()
    await more.tap()
    await expect(page.getByRole('region', { name: '更多功能', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(await color()).toBe(before)
  })
})

test('首页工具按钮的按压反馈不改变布局', async ({ page }) => {
  await financeFixture(page, 'top', { clock: false })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/#/')
  const button = page.getByRole('button', { name: '首页卡片', exact: true })
  await button.hover()
  const width = await button.evaluate(element => (element as HTMLElement).offsetWidth)
  // Firefox does not expose :active while holding Space. Verify pointer press
  // feedback and native keyboard activation as separate user interactions.
  await page.mouse.down()
  await expect.poll(() => button.evaluate(element => getComputedStyle(element).scale)).toBe('0.975')
  expect(await button.evaluate(element => (element as HTMLElement).offsetWidth)).toBe(width)
  await page.mouse.up()
  await expect(page.getByRole('dialog', { name: '首页卡片', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(button).toBeFocused()
  await button.press('Enter')
  await expect(page.getByRole('dialog', { name: '首页卡片', exact: true })).toBeVisible()
})
