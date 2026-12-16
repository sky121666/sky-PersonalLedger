import { expect, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'

async function setup(page: Page, width: number, theme: string) {
  await page.setViewportSize({ width, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: theme as 'light' | 'dark' })
  await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
  const errors = await financeFixture(page, 'top', { clock: false, contextRoutes: true })
  let fail = false
  let hold: Promise<void> = Promise.resolve()
  let loads = 0
  await page.context().route('**/api/v1/statistics/categories**', async route => {
    expect(route.request().method()).toBe('GET')
    loads++
    await hold
    return route.fulfill(fail
      ? { status: 503, json: { message: 'Synthetic statistics outage' } }
      : { json: { code: 0, data: { total: 320, items: Array.from({ length: 32 }, (_, i) => ({
        category_id: `category-${i}`, category_name: `测试分类${i}`, icon: 'car',
        color: '#007aff', amount: 10, percentage: 3.125, count: 1,
      })) } } })
  })
  return {
    errors, fail: (value: boolean) => { fail = value }, hold: (value: Promise<void>) => { hold = value }, loads: () => loads,
    expire: async () => page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 11_000)),
  }
}

for (const [width, theme] of [[390, 'dark'], [1440, 'light']] as const) {
  for (const browserBack of [false, true]) {
    test(`statistics cached return restores the category at ${width} ${browserBack ? 'Back' : 'button'}`, async ({ page }, info) => {
      const fixture = await setup(page, width, theme)
      await page.goto('/#/statistics?month=2026-09&type=expense')
      const target = page.getByRole('link', { name: '查看测试分类25支出明细', exact: true })
      const content = page.locator('.workspace-content')
      await target.scrollIntoViewIfNeeded()
      const before = await content.evaluate(element => element.scrollTop)
      expect(before).toBeGreaterThan(500)
      const rowY = (await target.boundingBox())!.y
      await target.click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('账单明细')
      expect(await content.evaluate(element => element.scrollTop)).toBe(0)
      if (browserBack) await page.goBack()
      else await page.getByRole('button', { name: '返回统计', exact: true }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('统计分析')
      await expect.poll(async () => Math.abs((await target.boundingBox())!.y - rowY)).toBeLessThan(3)
      await expect.poll(async () => Math.abs(await content.evaluate(element => element.scrollTop) - before)).toBeLessThan(3)
      await expect(target).toBeFocused()
      expect(fixture.loads()).toBe(1)
      await page.screenshot({ path: info.outputPath(`statistics-return-${width}-${browserBack}.png`) })
      const nav = page.getByRole('navigation', { name: '主导航', exact: true })
      await nav.getByRole('button', { name: '明细', exact: true }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('账单明细')
      await nav.getByRole('button', { name: '统计', exact: true }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('统计分析')
      await expect(page.locator('.statistics-category-row')).toHaveCount(32)
      await expect.poll(() => content.evaluate(element => element.scrollTop)).toBe(0)
      expect(fixture.errors).toEqual([])
    })
  }

  for (const activation of ['click', 'space', 'enter'] as const) test(`statistics return survives load failure and ${activation} retry at ${width}`, async ({ page }) => {
    const fixture = await setup(page, width, theme)
    await page.goto('/#/statistics?month=2026-09&type=expense')
    const target = page.getByRole('link', { name: '查看测试分类25支出明细', exact: true })
    await target.scrollIntoViewIfNeeded()
    const before = await page.locator('.workspace-content').evaluate(element => element.scrollTop)
    await target.click()
    await fixture.expire()
    fixture.fail(true)
    await page.getByRole('button', { name: '返回统计', exact: true }).click()
    const retry = page.getByRole('button', { name: '重新加载统计', exact: true })
    await expect(retry).toBeVisible()
    await expect(page.locator('.statistics-category-row')).toHaveCount(32)
    fixture.fail(false)
    if (activation === 'click') await retry.click()
    else {
      await retry.focus()
      await page.keyboard.press(activation === 'space' ? 'Space' : 'Enter')
    }
    await expect(target).toBeFocused()
    await expect.poll(async () => Math.abs(await page.locator('.workspace-content').evaluate(element => element.scrollTop) - before)).toBeLessThan(3)
    expect(fixture.errors).toEqual([])
  })

  test(`main navigation opens current-month statistics at the top after a drilldown at ${width}`, async ({ page }) => {
    const fixture = await setup(page, width, theme)
    await page.goto('/#/statistics')
    const target = page.getByRole('link', { name: '查看测试分类25支出明细', exact: true })
    await target.scrollIntoViewIfNeeded()
    await target.click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('账单明细')
    await page.getByRole('navigation', { name: '主导航', exact: true }).getByRole('button', { name: '统计', exact: true }).click()
    await expect(page.locator('.statistics-category-row')).toHaveCount(32)
    await expect.poll(() => page.locator('.workspace-content').evaluate(element => element.scrollTop)).toBe(0)
    await expect(target).not.toBeFocused()
    expect(fixture.errors).toEqual([])
  })

  test(`repeated browser Back and Forward retain the source reading position at ${width}`, async ({ page }) => {
    const fixture = await setup(page, width, theme)
    await page.goto('/#/statistics?month=2026-09&type=expense')
    const target = page.getByRole('link', { name: '查看测试分类25支出明细', exact: true })
    await target.scrollIntoViewIfNeeded()
    const content = page.locator('.workspace-content')
    const before = await content.evaluate(element => element.scrollTop)
    await target.click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('账单明细')
    await page.goBack()
    await expect(target).toBeFocused()
    await page.goForward()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('账单明细')
    await page.goBack()
    await expect.poll(async () => Math.abs(await content.evaluate(element => element.scrollTop) - before)).toBeLessThan(3)
    await expect(target).toBeFocused()
    expect(fixture.loads()).toBe(1)
    expect(fixture.errors).toEqual([])
  })

  for (const intent of ['scroll', 'month'] as const) {
    test(`statistics return does not override a newer ${intent} choice at ${width}`, async ({ page }) => {
      const fixture = await setup(page, width, theme)
      await page.goto('/#/statistics?month=2026-09&type=income')
      const target = page.getByRole('link', { name: '查看测试分类25收入明细', exact: true })
      await target.scrollIntoViewIfNeeded()
      await target.click()
      await fixture.expire()
      let release!: () => void
      fixture.hold(new Promise<void>(resolve => { release = resolve }))
      await page.getByRole('button', { name: '返回统计', exact: true }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('统计分析')
      if (intent === 'month') {
        await page.getByRole('button', { name: '上个月', exact: true }).click()
        await expect(page).toHaveURL(/month=2026-08/)
      } else {
        await page.locator('.workspace-content').hover()
        await page.mouse.wheel(0, 180)
        // mouse.wheel returns before native dispatch; preserve the scenario's
        // ordering: the user's scroll must arrive before the held response.
        await expect.poll(() => page.locator('.workspace-content').evaluate(element => element.scrollTop)).toBeGreaterThan(0)
      }
      release()
      await expect(page.locator('.statistics-category-row')).toHaveCount(32)
      await expect(target).not.toBeFocused()
      expect(await page.locator('.workspace-content').evaluate(element => element.scrollTop)).toBeLessThan(300)
      expect(fixture.errors).toEqual([])
    })
  }
}

test('支出峰值只查当天支出，返回保留收入分类和峰值焦点', async ({ page }) => {
  const fixture = await setup(page, 390, 'light')
  await page.goto('/#/statistics?month=2026-09&type=income')
  const peak = page.getByRole('link', { name: '查看9月10日支出明细', exact: true })
  await peak.focus()
  await peak.press('Enter')
  await expect(page).toHaveURL(/transactions\?/)
  const params = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
  expect(Object.fromEntries(params)).toMatchObject({
    start_date: '2026-09-10', end_date: '2026-09-10', type: 'expense', from_type: 'income',
  })
  await page.getByRole('button', { name: '返回统计', exact: true }).click()
  await expect(peak).toBeFocused()
  await expect(page.getByRole('group', { name: '分类类型' }).getByRole('button', { name: '收入' })).toHaveAttribute('aria-pressed', 'true')
  expect(fixture.errors).toEqual([])
})
