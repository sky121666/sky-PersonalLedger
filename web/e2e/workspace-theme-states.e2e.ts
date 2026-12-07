import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'
import { THEME_IDS } from '../src/design-system/themes/contract'
import { openHomeCanvas } from './homeCanvas'

test.use({ serviceWorkers: 'block' })

async function preview(page: Page, theme: string, scheme: string) {
  await page.evaluate(({ theme, scheme }) => {
    const root = document.documentElement
    root.dataset.ledgerTheme = theme; root.dataset.ledgerScheme = scheme
    root.classList.toggle('dark', scheme === 'dark'); root.style.colorScheme = scheme
  }, { theme, scheme })
}

// Use only on solid/transparent text surfaces; gradient hero is checked separately.
async function contrast(locator: Locator) {
  return locator.evaluate(element => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (color: string) => {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1)
      return [...ctx.getImageData(0, 0, 1, 1).data]
    }
    const composite = (front: number[], back: number[]) => back.map((c, i) => front[i]! * front[3]! / 255 + c * (1 - front[3]! / 255))
    const luminance = (c: number[]) => c.map(v => v / 255 <= .04045 ? v / 255 / 12.92 : ((v / 255 + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i]!, 0)
    const layers: number[][] = []
    for (let node: Element | null = element; node; node = node.parentElement) layers.unshift(rgba(getComputedStyle(node).backgroundColor))
    const bg = layers.reduce((back, front) => composite(front, back), [255, 255, 255])
    const a = luminance(composite(rgba(getComputedStyle(element).color), bg)), b = luminance(bg)
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
  })
}

for (const width of [320, 390, 768, 1440]) test(`首页与导航四主题明暗、取消和内容保全 ${width}`, async ({ page }, info) => {
  test.setTimeout(90_000)
  const errors = await financeFixture(page, 'top', { contextRoutes: true })
  await page.setViewportSize({ width, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/#/')
  const budget = page.getByRole('article', { name: '本月预算', exact: true })
  await expect(budget.locator('.widget-split')).toContainText('1,200.00')
  const before = await page.evaluate(() => ({ ...localStorage }))
  const text = await page.locator('.widget-grid').innerText()
  const surfaces = new Set<string>()
  const heroes = new Set<string>()
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    surfaces.add(await budget.evaluate(el => getComputedStyle(el).backgroundColor))
    heroes.add(await page.locator('.home-widget-assets').evaluate(el => getComputedStyle(el).backgroundImage))
    for (const selector of ['.widget-split', '.widget-badge']) {
      expect(await contrast(budget.locator(selector)), `${theme}/${scheme}/${selector}`).toBeGreaterThanOrEqual(4.5)
    }
    const current = page.locator('[aria-current="page"]').filter({ visible: true }).first()
    expect(await contrast(current), `${theme}/${scheme}/导航选中`).toBeGreaterThanOrEqual(4.5)
    expect(await page.locator('main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    expect(await page.locator('.widget-grid').innerText()).toEqual(text)
    await expect(page.locator('.home-widget-interactive').first()).toHaveCSS('transition-duration', '0s')
    await page.screenshot({ path: info.outputPath(`home-${width}-${theme}-${scheme}.png`), animations: 'disabled' })
  }
  expect(surfaces.size, '每套主题的卡面消费各自色系').toBe(8)
  expect(heroes.size, '净值卡不能固定为蓝色').toBe(8)
  await page.getByRole('button', { name: '首页卡片', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '首页卡片', exact: true })
  await expect(editor).toBeVisible()
  await editor.getByRole('button', { name: '添加家庭支出', exact: true }).click()
  await editor.getByRole('button', { name: '取消', exact: true }).click()
  await expect(editor).toBeHidden()
  await expect(page.getByRole('button', { name: '首页卡片', exact: true })).toBeFocused()
  const more = page.getByRole('button', { name: /^(打开更多导航|更多导航)$/ })
  await more.click()
  const menu = page.getByRole('region', { name: '更多功能', exact: true })
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(more).toBeFocused()
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(before)
  expect(errors).toEqual([])
})

test('首页失败重试保留成功卡片，键盘返回概况且减少动态不旋转', async ({ page }) => {
  const errors = await financeFixture(page, 'top', { contextRoutes: true })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  let failed = true
  await page.route('**/api/v1/budgets/summary', route => route.fulfill(failed
    ? { status: 503, json: { code: 500, message: '预算临时不可用' } }
    : { json: { code: 0, data: { total_amount: 6000, total_spent: 1200, percentage: 20, daily_available: 1600, days_remaining: 3, over_budget_categories: [] } } }))
  await page.goto('/#/')
  const alert = page.getByRole('alert').filter({ hasText: '对应数据' })
  await expect(alert).toBeVisible()
  await expect(page.locator('.home-widget-assets')).toContainText('8,800.00')
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    expect(await contrast(alert)).toBeGreaterThanOrEqual(4.5)
    expect(await contrast(page.locator('.home-widget-budget .widget-error'))).toBeGreaterThanOrEqual(4.5)
  }
  // Enter through the preceding refresh control, then use actual Tab order.
  await page.getByRole('button', { name: '刷新首页数据', exact: true }).click()
  await expect(page.getByRole('button', { name: '刷新首页数据', exact: true })).toBeEnabled()
  const tab = process.platform === 'darwin' && page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab'
  await page.keyboard.press(tab)
  const retry = alert.getByRole('button', { name: '重试', exact: true })
  await expect(retry).toBeFocused()
  failed = false
  await page.keyboard.press('Enter')
  await expect(alert).toBeHidden()
  await expect(page.getByRole('region', { name: '首页概况', exact: true })).toBeFocused()
  await expect(page.getByRole('progressbar', { name: '本月预算使用率' })).toHaveAttribute('aria-valuenow', '20')
  expect(errors).toEqual([])
})

test('卡片画廊账户选择与布局菜单在四主题下保留草稿和嵌套键盘状态', async ({ page }) => {
  const errors = await financeFixture(page, 'top', { contextRoutes: true })
  await page.setViewportSize({ width: 320, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/#/')
  const before = await page.evaluate(() => ({ ...localStorage }))
  await openHomeCanvas(page)
  await page.getByRole('button', { name: '添加小组件', exact: true }).click()
  const gallery = page.getByRole('dialog', { name: '组件画廊', exact: true })
  await gallery.getByRole('button', { name: '预览指定账户', exact: true }).click()
  await gallery.getByRole('button', { name: '组件关联账户', exact: true }).click()
  const search = gallery.getByRole('combobox', { name: '搜索账户', exact: true })
  await search.fill('日常')
  await search.press('ArrowDown')
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    expect(await contrast(gallery.locator('.picker-option.is-active'))).toBeGreaterThanOrEqual(4.5)
    expect(await contrast(gallery.locator('.picker-group'))).toBeGreaterThanOrEqual(4.5)
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('日常')
    expect(await gallery.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await search.press('Enter')
  await expect(gallery.getByRole('button', { name: '组件关联账户' })).toContainText('日常银行卡')
  await page.keyboard.press('Escape')
  await expect(gallery).toBeHidden()
  await expect(page.getByRole('button', { name: '添加小组件', exact: true })).toBeFocused()
  const menuTrigger = page.getByRole('button', { name: '账户净值选项', exact: true })
  await menuTrigger.click()
  const menu = page.getByRole('region', { name: '账户净值选项菜单', exact: true })
  await expect(menu.getByRole('button', { name: '账户净值：上移', exact: true })).toBeDisabled()
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    expect(await contrast(menu.getByRole('button', { name: '账户净值：下移', exact: true }))).toBeGreaterThanOrEqual(4.5)
    expect(await menu.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await page.keyboard.press('Escape')
  await expect(menuTrigger).toBeFocused()
  await page.getByRole('button', { name: '取消编辑', exact: true }).click()
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(before)
  expect(errors).toEqual([])
})

for (const percentage of [20, 85, 130]) test(`预算进度图形在四主题明暗中可辨 ${percentage}%`, async ({ page }) => {
  const errors = await financeFixture(page, 'top', { contextRoutes: true })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/api/v1/budgets/summary', route => route.fulfill({ json: { code: 0, data: {
    total_amount: 100, total_spent: percentage, percentage, daily_available: 0, days_remaining: 3, over_budget_categories: [],
  } } }))
  await page.goto('/#/')
  const progress = page.getByRole('progressbar', { name: '本月预算使用率', exact: true })
  await expect(progress).toHaveAttribute('aria-valuenow', String(Math.min(100, percentage)))
  await expect(progress).toHaveAttribute('aria-valuetext', `${percentage}%`)
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    const ratio = await progress.evaluate(element => {
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
      const luminance = (color: string) => {
        ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1)
        const data = [...ctx.getImageData(0, 0, 1, 1).data]
        if (data[3] !== 255) throw new Error('Progress contrast requires opaque fill and track')
        return data.slice(0, 3).map(c => c / 255 <= .04045 ? c / 255 / 12.92 : ((c / 255 + .055) / 1.055) ** 2.4)
          .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i]!, 0)
      }
      const track = luminance(getComputedStyle(element).backgroundColor)
      const fill = luminance(getComputedStyle(element.firstElementChild!).backgroundColor)
      return (Math.max(track, fill) + .05) / (Math.min(track, fill) + .05)
    })
    expect(ratio, `${theme}/${scheme}/${percentage}`).toBeGreaterThanOrEqual(3)
  }
  expect(errors).toEqual([])
})

test('首页与分类页按同一实体映射显示色，主题切换不改写历史原色', async ({ page }) => {
  const errors = await financeFixture(page, 'top', { contextRoutes: true })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const colors = async (target: Locator) => target.evaluate(el => {
    const style = getComputedStyle(el)
    return { foreground: style.color, background: style.backgroundColor, raw: style.getPropertyValue('--classification-raw').trim() }
  })
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await page.goto('/#/')
    const icon = page.locator('.home-widget-transactions .classification-tone').first()
    await expect(icon).toBeVisible()
    await preview(page, theme, scheme)
    const homeColor = await colors(icon)
    expect(homeColor.raw).toBe('#007aff')
    await page.goto('/#/categories')
    const category = page.getByRole('article').filter({ has: page.getByRole('heading', { name: '餐饮', exact: true }) }).locator('.classification-tone')
    await expect(category).toBeVisible()
    await preview(page, theme, scheme)
    expect(await colors(category)).toEqual(homeColor)
  }
  expect(errors).toEqual([])
})
