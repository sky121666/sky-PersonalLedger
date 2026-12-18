import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'
import { THEME_IDS } from '../src/design-system/themes/contract'

test.use({ serviceWorkers: 'block' })
const longName = '历史餐饮分类'.repeat(8)
const amount = 123456789012.34
const categories = Array.from({ length: 32 }, (_, index) => ({
  category_id: `category-${index}`, category_name: index === 0 ? longName : `测试分类${index}`,
  icon: 'utensils', color: index % 2 ? '#123abc' : '#34C759',
  amount: index === 0 ? amount : 100, percentage: index === 0 ? 99 : 1 / 31, count: 1,
}))

test('320px真实Demo摘要金额保持整行', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const errors = await financeFixture(page, 'top', { contextRoutes: true, clock: false })
  await page.context().route('**/api/v1/statistics/overview**', route => route.request().method() === 'GET'
    ? route.fulfill({ json: { code: 0, data: { income: 10000, expense: 399.5, balance: 9600.5,
      income_change: 0, expense_change: 0, daily_average: 13.32, transaction_count: 5 } } })
    : route.fallback())
  await page.goto('/#/statistics?month=2026-09')
  const values = page.locator('.statistics-summary strong')
  await expect(values).toHaveText(['¥399.50', '¥10,000.00', '¥9,600.50'])
  for (const id of THEME_IDS) for (const mode of ['light', 'dark'] as const) {
    await theme(page, id, mode)
    await fullTextFits(values)
    for (const value of await values.all()) {
      const lines = await value.evaluate(element => {
        const range = document.createRange()
        range.selectNodeContents(element)
        return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size
      })
      expect(lines, await value.textContent() || '').toBe(1)
    }
    await page.locator('.statistics-summary').screenshot({ path: info.outputPath(`summary-demo-320-${id}-${mode}.png`) })
  }
  expect(errors).toEqual([])
})

async function setup(page: Page) {
  const errors = await financeFixture(page, 'top', { contextRoutes: true, clock: false })
  await page.clock.setFixedTime(new Date('2026-10-28T04:00:00Z'))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const control = { trendMonths: [] as string[], fail: false, empty: false, hold: Promise.resolve(), loads: { overview: 0, categories: 0, trend: 0 } }
  const writes: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/') && request.method() !== 'GET' && path !== '/api/v1/auth/refresh') writes.push(`${request.method()} ${path}`)
  })
  await page.context().route('**/api/v1/statistics/**', async route => {
    if (route.request().method() !== 'GET') return route.fallback()
    const url = new URL(route.request().url())
    const key = url.pathname.split('/').pop() as keyof typeof control.loads
    if (!['overview', 'categories', 'trend'].includes(key)) return route.fallback()
    control.loads[key]++
    if (key === 'trend') control.trendMonths.push(url.searchParams.get('month') ?? '')
    if (key === 'categories') {
      await control.hold
      if (control.fail) return route.fulfill({ status: 503, json: { code: 500, message: '统计暂不可用' } })
    }
    const data = key === 'categories' ? { total: control.empty ? 0 : amount + 3100, items: control.empty ? [] : categories }
      : key === 'overview' ? { income: control.empty ? 0 : amount, expense: control.empty ? 0 : 87654321.09, balance: control.empty ? 0 : 123369134691.25, income_change: 0, expense_change: 0, daily_average: 0, transaction_count: control.empty ? 0 : 32 }
        : { total_income: control.empty ? 0 : amount, total_expense: control.empty ? 0 : 87654321.09, items: control.empty ? [] : [{ date: `${url.searchParams.get('month')}-10`, income: amount, expense: 87654321.09, balance: 123369134691.25 },
          { date: `${url.searchParams.get('month')}-15`, income: 0, expense: 1, balance: -1 },
          { date: `${url.searchParams.get('month')}-18`, income: 0, expense: 2, balance: -2 }] }
    await route.fulfill({ json: { code: 0, data } })
  })
  return { control, errors, writes }
}

async function theme(page: Page, themeId: string, mode: 'light' | 'dark') {
  await page.evaluate(({ themeId, mode }) => {
    const key = 'personal-ledger:appearance:v1'
    const oldValue = localStorage.getItem(key)
    const newValue = JSON.stringify({
      version: 1,
      revision: `t6-${themeId}-${mode}-${Date.now()}`,
      value: { themeId, mode },
    })
    localStorage.setItem(key, newValue)
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue, storageArea: localStorage }))
  }, { themeId, mode })
  await expect(page.locator('html')).toHaveAttribute('data-ledger-theme', themeId)
  await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', mode)
}

async function retainedSettings(page: Page) {
  return page.evaluate(() => ({
    local: Object.fromEntries(Object.entries(localStorage).filter(([key]) => key !== 'personal-ledger:appearance:v1')),
    session: { ...sessionStorage },
  }))
}

async function fullTextFits(locator: Locator) {
  for (const item of await locator.all()) {
    const result = await item.evaluate(element => {
      const rect = element.getBoundingClientRect(), range = document.createRange()
      range.selectNodeContents(element)
      const text = range.getBoundingClientRect()
      return { overflow: element.scrollWidth - element.clientWidth,
        clipped: text.left < rect.left - 1 || text.right > rect.right + 1 || text.bottom > rect.bottom + 1 }
    })
    expect(result, await item.textContent() || '').toEqual({ overflow: 0, clipped: false })
  }
}

async function contrast(locator: Locator) {
  return locator.evaluate(element => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (color: string) => {
      canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1)
      return [...canvas.getImageData(0, 0, 1, 1).data]
    }
    const composite = (front: number[], back: number[]) => back.map((c, i) => front[i]! * front[3]! / 255 + c * (1 - front[3]! / 255))
    const layers = []
    for (let node: Element | null = element; node; node = node.parentElement) layers.unshift(rgba(getComputedStyle(node).backgroundColor))
    const background = layers.reduce((back, front) => composite(front, back), [255, 255, 255])
    const luminance = (color: number[]) => color.map(c => c / 255 <= .04045 ? c / 255 / 12.92 : ((c / 255 + .055) / 1.055) ** 2.4)
      .reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i]!, 0)
    const a = luminance(composite(rgba(getComputedStyle(element).color), background)), b = luminance(background)
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
  })
}

for (const width of [320, 390, 768, 1440]) test(`长金额和环图四主题明暗 ${width}px`, async ({ page }, info) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width, height: 900 })
  const audit = await setup(page)
  await page.goto('/#/statistics?month=2026-09&type=expense')
  await page.getByRole('button', { name: '同看', exact: true }).click()
  const day = page.locator('[data-trend-day="2026-09-10"]')
  await day.focus()
  const tooltip = page.getByRole('tooltip')
  await expect(tooltip).toContainText('收入 ¥123,456,789,012.34')
  const before = { ...audit.control.loads }
  const settings = await retainedSettings(page)
  const ratios: Record<string, number> = {}
  for (const id of THEME_IDS) for (const mode of ['light', 'dark'] as const) {
    await theme(page, id, mode)
    await expect(day).toBeFocused()
    await expect(tooltip).toBeVisible()
    await fullTextFits(page.locator('.statistics-yaxis > span, .statistics-summary strong, .statistics-tooltip > *'))
    const box = (await tooltip.boundingBox())!, plot = (await page.locator('.statistics-trend-plot').boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(plot.x - 1)
    expect(box.x + box.width).toBeLessThanOrEqual(plot.x + plot.width + 1)
    const shadow = await tooltip.evaluate(element => {
      const probe = document.createElement('div')
      probe.style.boxShadow = 'var(--ledger-shadow-overlay)'
      element.appendChild(probe)
      const expected = getComputedStyle(probe).boxShadow
      probe.remove()
      return { actual: getComputedStyle(element).boxShadow, expected }
    })
    expect(shadow.actual).toBe(shadow.expected)
    for (const selector of ['.statistics-tooltip .income', '.statistics-tooltip .expense', '.statistics-yaxis', '.statistics-summary p']) {
      const value = await contrast(page.locator(selector).first())
      ratios[`${id}/${mode}/${selector}`] = value
      expect(value).toBeGreaterThanOrEqual(4.5)
    }
    await page.locator('.statistics-chart-card').screenshot({ path: info.outputPath(`trend-${width}-${id}-${mode}.png`), animations: 'disabled' })
  }
  await page.locator('.statistics-ring-details summary').click()
  for (const id of THEME_IDS) for (const mode of ['light', 'dark'] as const) {
    await theme(page, id, mode)
    await expect(page.locator('.statistics-ring-details')).toHaveAttribute('open', '')
    await fullTextFits(page.locator('.statistics-ring strong, .statistics-category-name, .statistics-category-row strong'))
    const ring = page.locator('.statistics-ring')
    expect(await ring.getAttribute('style')).toContain('var(--ledger-series-')
    const painted = await ring.evaluate(element => {
      const probe = document.createElement('span')
      element.appendChild(probe)
      probe.style.backgroundColor = 'color-mix(in srgb, #34C759 68%, var(--ledger-text))'
      const classicGreen = getComputedStyle(probe).backgroundColor
      probe.remove()
      return { backgroundImage: getComputedStyle(element).backgroundImage, classicGreen }
    })
    if (id === 'classic') expect(painted.backgroundImage).toContain(painted.classicGreen)
    else expect(painted.backgroundImage).not.toContain(painted.classicGreen)
    expect(painted.backgroundImage).toContain('conic-gradient')
    expect(await contrast(ring.locator('strong'))).toBeGreaterThanOrEqual(4.5)
    await ring.screenshot({ path: info.outputPath(`ring-${width}-${id}-${mode}.png`) })
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  expect(await page.locator('.finance-content').evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
  expect(audit.control.loads).toEqual(before)
  expect(await retainedSettings(page)).toEqual(settings)
  expect(audit.errors).toEqual([])
  expect(audit.writes).toEqual([])
  await info.attach('contrast-ratios', { contentType: 'application/json', body: JSON.stringify(ratios) })
})

for (const width of [390, 1440]) for (const activation of ['click', 'enter', 'space'] as const) {
  test(`下钻返回失败后${activation}重试恢复原分类焦点滚动 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const audit = await setup(page)
    await page.goto('/#/statistics?month=2026-09&type=expense')
    const target = page.getByRole('link', { name: '查看测试分类25支出明细', exact: true })
    const content = page.locator('.workspace-content')
    await target.scrollIntoViewIfNeeded()
    const top = await content.evaluate(element => element.scrollTop)
    const y = (await target.boundingBox())!.y
    await target.click()
    await page.clock.setFixedTime(new Date('2026-10-28T04:00:11Z'))
    audit.control.fail = true
    await page.getByRole('button', { name: '返回统计', exact: true }).click()
    const retry = page.getByRole('button', { name: '重新加载统计', exact: true })
    await expect(retry).toBeVisible()
    await expect(page.locator('.statistics-category-row')).toHaveCount(32)
    await theme(page, 'smoky-rose', 'dark')
    audit.control.fail = false
    if (activation === 'click') await retry.click()
    else { await retry.focus(); await page.keyboard.press(activation === 'enter' ? 'Enter' : 'Space') }
    await expect(target).toBeFocused()
    await expect.poll(async () => Math.abs(await content.evaluate(element => element.scrollTop) - top)).toBeLessThan(3)
    expect(Math.abs((await target.boundingBox())!.y - y)).toBeLessThan(3)
    expect(audit.control.loads.categories).toBe(3)
    expect(audit.errors).toEqual([])
    expect(audit.writes).toEqual([])
  })
}

test('键盘Arrow Home End Escape与主题切换保留日期', async ({ page }) => {
  const audit = await setup(page)
  await page.goto('/#/statistics?month=2026-09&type=income')
  await page.getByRole('button', { name: '同看', exact: true }).click()
  const first = page.locator('[data-trend-day="2026-09-01"]'), last = page.locator('[data-trend-day="2026-09-30"]')
  await last.focus()
  await last.press('Home'); await expect(first).toBeFocused()
  await first.press('ArrowLeft'); await expect(last).toBeFocused()
  await last.press('ArrowRight'); await expect(first).toBeFocused()
  await first.press('End'); await expect(last).toBeFocused()
  await last.press('ArrowLeft')
  const selected = page.locator('[data-trend-day="2026-09-29"]')
  await selected.press('Escape')
  await expect(page.getByRole('tooltip')).toBeHidden()
  await expect(selected).toBeFocused()
  await expect(selected).toHaveAttribute('tabindex', '0')
  await theme(page, 'mist-blue', 'dark')
  await expect(selected).toBeFocused()
  await expect(page.getByRole('tooltip')).toBeHidden()
  await selected.press('ArrowRight')
  await expect(page.getByRole('tooltip')).toContainText('9月30日')
  expect(audit.control.loads).toEqual({ overview: 1, categories: 1, trend: 2 })
  expect([...audit.control.trendMonths].sort()).toEqual(['2026-08', '2026-09'])
  expect(audit.errors).toEqual([])
})

test('失败重试忙碌防重与焦点在四主题明暗中保全', async ({ page }, info) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 320, height: 900 })
  const audit = await setup(page)
  audit.control.fail = true
  await page.goto('/#/statistics?month=2026-09')
  const retry = page.getByRole('button', { name: '重新加载统计', exact: true })
  await expect(retry).toBeEnabled()
  await retry.focus()
  let release!: () => void
  audit.control.hold = new Promise<void>(resolve => { release = resolve })
  await retry.press('Enter')
  const busy = page.getByRole('button', { name: '重新加载统计中…', exact: true })
  await expect(busy).toBeDisabled()
  await expect(busy).toHaveAttribute('aria-busy', 'true')
  for (const width of [320, 390, 768, 1440]) for (const id of THEME_IDS) for (const mode of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: 900 })
    await theme(page, id, mode)
    await expect(busy).toBeDisabled()
    expect(await contrast(page.getByRole('alert').filter({ has: busy }))).toBeGreaterThanOrEqual(4.5)
    await page.screenshot({ path: info.outputPath(`retry-${width}-${id}-${mode}.png`), animations: 'disabled' })
  }
  await busy.dispatchEvent('click')
  expect(audit.control.loads.categories).toBe(2)
  release()
  await expect(retry).toBeEnabled()
  await expect(retry).toBeFocused()
  audit.control.fail = false
  await retry.press('Space')
  await expect(page.getByRole('region', { name: '月度统计结果', exact: true })).toBeFocused()
  await expect(page.locator('.statistics-category-row')).toHaveCount(32)
  expect(audit.control.loads.categories).toBe(3)
  expect(audit.errors).toEqual([])
  expect(audit.writes).toEqual([])
})

for (const back of ['button', 'browser'] as const) test(`主题切换保留阅读位置和下钻返回 ${back}`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 })
  const audit = await setup(page)
  await page.goto('/#/statistics?month=2026-09&type=income')
  const target = page.getByRole('link', { name: '查看测试分类25收入明细', exact: true }), content = page.locator('.workspace-content')
  await target.scrollIntoViewIfNeeded()
  await target.focus()
  const before = await content.evaluate(element => element.scrollTop)
  const offset = (await target.boundingBox())!.y
  for (const id of THEME_IDS) for (const mode of ['light', 'dark'] as const) {
    await theme(page, id, mode)
    await expect(target).toBeFocused()
    expect(await content.evaluate(element => element.scrollTop)).toBe(before)
  }
  await target.click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('账单明细')
  await theme(page, 'pearl-lilac', 'dark')
  if (back === 'browser') await page.goBack()
  else await page.getByRole('button', { name: '返回统计', exact: true }).click()
  await expect(target).toBeFocused()
  expect(Math.abs((await target.boundingBox())!.y - offset)).toBeLessThan(3)
  expect(Math.abs(await content.evaluate(element => element.scrollTop) - before)).toBeLessThan(3)
  expect(audit.control.loads).toEqual({ overview: 1, categories: 1, trend: 2 })
  expect([...audit.control.trendMonths].sort()).toEqual(['2026-08', '2026-09'])
  expect(audit.errors).toEqual([])
  expect(audit.writes).toEqual([])
})

test('加载和空状态在四主题明暗下不制造零值柱子', async ({ page }) => {
  const audit = await setup(page)
  audit.control.empty = true
  let release!: () => void
  audit.control.hold = new Promise<void>(resolve => { release = resolve })
  await page.goto('/#/statistics?month=2026-09')
  await expect(page.getByRole('status').filter({ hasText: '统计加载中' })).toBeVisible()
  for (const width of [320, 390, 768, 1440]) for (const id of THEME_IDS) for (const mode of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: 900 })
    await theme(page, id, mode)
    await expect(page.locator('.statistics-summary')).toHaveAttribute('aria-busy', 'true')
    expect(await contrast(page.locator('.statistics-trend-message'))).toBeGreaterThanOrEqual(4.5)
  }
  release()
  await expect(page.getByRole('status').filter({ hasText: '暂无已记收支' })).toBeVisible()
  for (const width of [320, 390, 768, 1440]) for (const id of THEME_IDS) for (const mode of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: 900 })
    await theme(page, id, mode)
    await expect(page.locator('.statistics-summary')).toHaveAttribute('aria-busy', 'false')
    await expect(page.locator('[data-trend-day], .statistics-legend, .statistics-ring')).toHaveCount(0)
    await expect(page.locator('.statistics-summary')).toContainText('¥0.00')
    expect(await contrast(page.locator('.statistics-trend-message'))).toBeGreaterThanOrEqual(4.5)
  }
  expect(audit.control.loads).toEqual({ overview: 1, categories: 1, trend: 2 })
  expect([...audit.control.trendMonths].sort()).toEqual(['2026-08', '2026-09'])
  expect(audit.errors).toEqual([])
  expect(audit.writes).toEqual([])
})

for (const intent of ['scroll', 'pointer', 'tab'] as const) test(`主动${intent}后异步统计返回不覆盖新阅读位置和焦点 390px`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  const errors = await financeFixture(page, 'top', { contextRoutes: true, clock: false })
  let hold = Promise.resolve()
  await page.context().route('**/api/v1/statistics/categories**', async route => {
    if (route.request().method() !== 'GET') return route.fallback()
    await hold
    await route.fulfill({ json: { code: 0, data: { total: 320, items: Array.from({ length: 32 }, (_, i) => ({
      category_id: `category-${i}`, category_name: `测试分类${i}`, icon: 'car', color: '#007aff', amount: 10, percentage: 3.125, count: 1,
    })) } } })
  })
  await page.goto('/#/statistics?month=2026-09&type=income')
  const target = page.getByRole('link', { name: '查看测试分类25收入明细', exact: true })
  await target.scrollIntoViewIfNeeded()
  await target.click()
  await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 11_000))
  let release!: () => void
  hold = new Promise<void>(resolve => { release = resolve })
  await page.getByRole('button', { name: '返回统计', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('统计分析')
  if (intent === 'scroll') {
    let delivered!: () => void
    const wheel = new Promise<void>(resolve => { delivered = resolve })
    await page.exposeFunction('statisticsWheelDelivered', delivered)
    await page.evaluate(() => {
      document.querySelector('.workspace-content')!.addEventListener('wheel', () => {
        void (window as unknown as { statisticsWheelDelivered: () => Promise<void> }).statisticsWheelDelivered()
      }, { once: true })
    })
    await page.locator('.workspace-content').hover()
    await page.mouse.wheel(0, 180)
    // mouse.wheel returns before dispatch: hold data until the user's DOM event.
    await wheel
  } else if (intent === 'pointer') {
    await page.getByRole('heading', { level: 1 }).click()
  } else {
    await page.getByRole('button', { name: '上个月', exact: true }).focus()
    await page.keyboard.press(process.platform === 'darwin' && page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab')
    await expect(page.getByRole('button', { name: '下个月', exact: true })).toBeFocused()
  }
  release()
  await expect(page.locator('.statistics-summary')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('.statistics-category-row')).toHaveCount(32)
  await expect(target).not.toBeFocused()
  expect(await page.locator('.workspace-content').evaluate(element => element.scrollTop)).toBeLessThan(300)
  if (intent === 'tab') await expect(page.getByRole('button', { name: '下个月', exact: true })).toBeFocused()
  expect(errors).toEqual([])
})

for (const colors of [['#00FF00', '#FF0000'], ['#007aff', '#ff9500']]) {
  test(`环图50/50原色兼容与稳定ID碰撞分界 ${colors.join('/')}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 320, height: 900 })
    const audit = await setup(page)
    await page.context().route('**/api/v1/statistics/categories**', route => route.request().method() === 'GET'
      ? route.fulfill({ json: { code: 0, data: { total: 100, items: [0, 6].map((id, index) => ({
        category_id: `category-${id}`, category_name: `独立分类${index + 1}`, color: colors[index], icon: 'utensils', percentage: 50, amount: 50, count: 1,
      })) } } }) : route.fallback())
    await page.goto('/#/statistics?month=2026-09')
    await page.locator('.statistics-ring-details summary').click()
    const ring = page.locator('.statistics-ring')
    for (const id of THEME_IDS) for (const mode of ['light', 'dark'] as const) {
      await theme(page, id, mode)
      const result = await ring.evaluate((element, colors) => {
        const probe = document.createElement('span')
        element.appendChild(probe)
        const resolve = (color: string) => { probe.style.backgroundColor = color; return getComputedStyle(probe).backgroundColor }
        const expected = (document.documentElement.dataset.ledgerTheme === 'classic'
          ? colors.map(color => `color-mix(in srgb, ${color} 68%, var(--ledger-text))`)
          : ['var(--ledger-series-1)', 'var(--ledger-series-1)']).map(resolve)
        const separator = resolve('var(--fp-solid)')
        probe.remove()
        return { expected, separator, image: getComputedStyle(element).backgroundImage,
          rows: [...document.querySelectorAll('.statistics-category-track i')].map(row => getComputedStyle(row).backgroundColor) }
      }, colors)
      expect(result.rows).toEqual(result.expected)
      expect(result.image).toContain(`${result.expected[0]} 0%`)
      expect(result.image).toContain(`${result.expected[1]} 50%`)
      if (id !== 'classic') {
        for (const stop of ['49.75%', '50%', '99.75%', '100%']) expect(result.image).toContain(`${result.separator} ${stop}`)
      }
      await expect(page.locator('.statistics-category-row')).toHaveCount(2)
      await expect(page.locator('.statistics-category-row strong')).toHaveText(['¥50.00', '¥50.00'])
      await ring.screenshot({ path: info.outputPath(`two-sectors-${id}-${mode}.png`) })
    }
    expect(audit.errors).toEqual([])
    expect(audit.writes).toEqual([])
  })
}

test('1280分类保留classic同原色压缩与新主题独立分界', async ({ page }, info) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 390, height: 900 })
  const audit = await setup(page)
  let loads = 0
  await page.context().route('**/api/v1/statistics/categories**', route => {
    if (route.request().method() !== 'GET') return route.fallback()
    loads++
    return route.fulfill({ json: { code: 0, data: { total: 1280, items: Array.from({ length: 1280 }, (_, index) => ({
      category_id: `category-${index}`, category_name: `模拟分类${index + 1}`, icon: 'wallet', color: index < 640 ? '#007AFF' : '#34C759',
      percentage: .078125, amount: 1, count: 1,
    })) } } })
  })
  await page.goto('/#/statistics?month=2026-09')
  await expect(page.locator('.statistics-category-row')).toHaveCount(1280)
  await page.locator('.statistics-ring-details summary').click()
  const ring = page.locator('.statistics-ring')
  const definitions = await ring.evaluate(element => ({
    raw: (element as HTMLElement).style.getPropertyValue('--statistics-pie-raw'),
    adapted: (element as HTMLElement).style.getPropertyValue('--statistics-pie-adapted'),
  }))
  expect(definitions.raw).toBe('conic-gradient(color-mix(in srgb, #007AFF 68%, var(--ledger-text)) 0% 50%, color-mix(in srgb, #34C759 68%, var(--ledger-text)) 50% 100%)')
  expect(definitions.raw.length).toBeLessThan(256)
  expect(definitions.adapted.match(/var\(--ledger-series-/g)).toHaveLength(1280)
  expect(definitions.adapted.match(/var\(--fp-solid\)/g)).toHaveLength(1280)
  for (const id of THEME_IDS) for (const mode of ['light', 'dark'] as const) {
    await theme(page, id, mode)
    expect(await ring.evaluate(element => getComputedStyle(element).backgroundImage)).toContain('conic-gradient')
    await expect(ring).toContainText('¥1,280.00')
    await ring.screenshot({ path: info.outputPath(`scale-${id}-${mode}.png`) })
  }
  await page.getByRole('button', { name: '上个月', exact: true }).click()
  await expect(page).toHaveURL(/month=2026-08/)
  await expect(page.locator('.statistics-summary')).toHaveAttribute('aria-busy', 'false')
  await page.getByRole('group', { name: '分类类型' }).getByRole('button', { name: '收入', exact: true }).click()
  await expect(page).toHaveURL(/type=income/)
  await expect(page.locator('.statistics-category-row')).toHaveCount(1280)
  expect(loads).toBe(3)
  expect(audit.errors).toEqual([])
  expect(audit.writes).toEqual([])
})
