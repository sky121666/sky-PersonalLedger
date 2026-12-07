import { expect, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'

test.use({ serviceWorkers: 'block' })
const yearPath = '/export/years', reportPath = '/export/report/yearly', trendPath = '/statistics/asset-trend'
async function setup(page: Page, long = false) {
  const errors = await financeFixture(page, 'top', { contextRoutes: true, clock: false })
  const failures = new Set<string>(), gates = new Map<string, Promise<void>>()
  const requests: string[] = []
  let empty = false
  const amount = long ? 9876543210.12 : 5000
  await page.context().route('**/api/v1/**', async route => {
    const url = new URL(route.request().url()), path = url.pathname.replace('/api/v1', '')
    if (![yearPath, reportPath, trendPath, '/export/transactions/csv'].includes(path)) return route.fallback()
    expect(route.request().method()).toBe('GET')
    requests.push(path + url.search)
    const gate = gates.get(path); gates.delete(path); if (gate) await gate
    if (failures.has(path)) return route.fulfill({ status: 503, json: { code: 503, message: '测试读取失败' } })
    if (path === '/export/transactions/csv') return route.fulfill({ contentType: 'text/csv', body: 'date,amount\n2026-01-01,1' })
    const year = Number(url.searchParams.get('year') || 2026)
    const data = path === yearPath ? { years: [2026, 2025] } : path === trendPath ? {
      items: Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, total_assets: amount, total_debts: 0, net_worth: i === 0 ? -amount : amount, month_income: 0, month_expense: 0 })),
      current_assets: amount, current_debts: 0, current_net_worth: amount,
    } : {
      year, total_income: empty ? 0 : amount, total_expense: empty ? 0 : 100, net_savings: empty ? 0 : amount - 100, savings_rate: 0,
      monthly_data: Array.from({ length: 12 }, (_, i) => ({ month: `${i + 1}月`, income: empty ? 0 : amount, expense: empty ? 0 : 100, balance: empty ? 0 : amount - 100 })),
      top_expenses: empty ? [] : [{ category_id: 'food', category_name: long ? '家庭年度大额支出长名称'.repeat(4) : '餐饮', category_icon: 'utensils', amount, percentage: 100, count: 1 }],
      top_incomes: [], transaction_count: empty ? 0 : 1, average_expense: empty ? 0 : 100, average_income: empty ? 0 : amount,
      max_expense_month: empty ? '' : `${year}-01`, min_expense_month: '', best_savings_month: '', max_single_expense: empty ? 0 : amount,
      max_expense_remark: '', active_days: empty ? 0 : 1, daily_avg_expense: 0,
    }
    return route.fulfill({ json: { code: 0, data } })
  })
  return { errors, failures, requests, setEmpty: () => { empty = true }, defer(path: string) {
    let release!: () => void; gates.set(path, new Promise<void>(resolve => { release = resolve })); return release
  } }
}

test('年度导出等待保留下载图标的方向，反馈独立于图标语义', async ({ page }) => {
  const f = await setup(page)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/#/report')
  await expect(page.locator('.report-summary')).toBeVisible()
  const release = f.defer('/export/transactions/csv')
  const button = page.getByRole('button', { name: '导出年度 CSV', exact: true })
  await button.click()
  await expect(button).toHaveAttribute('aria-busy', 'true')
  try {
    expect(await button.locator('svg').evaluate(element => getComputedStyle(element).animationName)).toBe('none')
    expect(await button.evaluate(element => getComputedStyle(element, '::after').animationName)).toBe('ledger-busy')
  } finally { release() }
  await expect(button).toBeEnabled()
  expect(f.errors).toEqual([])
})

for (const [path, name, fallback] of [
  [yearPath, '重新加载年份', 'select[aria-label="报告年份"]'],
  [reportPath, '重新加载报告', '.report-summary'],
  [trendPath, '重新加载净值走势', '[data-report-asset-heading]'],
] as const) test(`report retry keeps focus and prevents duplicate requests: ${path}`, async ({ page }) => {
  const f = await setup(page); f.failures.add(path)
  await page.goto('/#/report')
  const button = page.getByRole('button', { name, exact: true })
  await expect(button).toBeVisible(); await button.focus()
  const release = f.defer(path); f.failures.delete(path)
  await button.press('Enter'); await expect(button).toBeDisabled()
  await button.press('Enter'); release()
  await expect(button).toHaveCount(0)
  await expect(page.locator(fallback)).toBeFocused()
  expect(f.requests.filter(r => r.startsWith(path)).length).toBe(2)
  expect(f.errors).toEqual([])
})

test('report keyboard selection is visible, mouse hover does not override focused month and Escape clears', async ({ page }) => {
  const f = await setup(page)
  await page.goto('/#/report')
  const buttons = page.locator('[data-asset-month]'), value = page.locator('.report-asset-value')
  await buttons.last().focus(); await buttons.last().press('Home')
  await expect(buttons.first()).toBeFocused(); await expect(buttons.first()).toHaveAttribute('aria-pressed', 'true')
  await expect(value).toContainText('−¥5,000.00')
  await buttons.nth(5).hover(); await expect(value).toContainText('2026-01')
  await buttons.first().press('Escape'); await expect(buttons.first()).toHaveAttribute('tabindex', '0')
  await buttons.first().press('ArrowRight'); await expect(buttons.nth(1)).toBeFocused()
  await buttons.nth(1).press('End'); await expect(buttons.last()).toBeFocused()
  await buttons.last().press('Escape'); await expect(value).toContainText('当前账户净值')
  await expect(page.locator('[data-asset-month][aria-pressed="true"]')).toHaveCount(0)
  expect(f.errors).toEqual([])
})

for (const [path, name] of [[yearPath, '重新加载年份'], [reportPath, '重新加载报告'], [trendPath, '重新加载净值走势']] as const) {
  for (const key of ['Enter', 'Space']) test(`failed report retry keeps its keyboard target ${path} ${key}`, async ({ page }) => {
    const f = await setup(page); f.failures.add(path); await page.goto('/#/report')
    const retry = page.getByRole('button', { name, exact: true }); await expect(retry).toBeVisible(); await retry.focus()
    await retry.press(key)
    await expect.poll(() => f.requests.filter(r => r.startsWith(path)).length).toBe(2)
    await expect(retry).toBeEnabled(); await expect(retry).toBeFocused()
    f.failures.delete(path); await page.keyboard.press(key)
    await expect(retry).toHaveCount(0)
    expect(f.requests.filter(r => r.startsWith(path)).length).toBe(3); expect(f.errors).toEqual([])
  })
}

test('report text and chart colors remain readable in all themes without changing preferences', async ({ page }) => {
  const f = await setup(page); await page.emulateMedia({ reducedMotion: 'reduce' }); await page.goto('/#/report')
  await expect(page.locator('.report-summary')).toBeVisible()
  const before = await page.evaluate(() => ({ ...localStorage }))
  for (const theme of ['classic', 'pearl-lilac', 'mist-blue', 'smoky-rose']) for (const mode of ['light', 'dark']) {
    await page.evaluate(({ theme, mode }) => {
      const root = document.documentElement; root.dataset.ledgerTheme = theme; root.dataset.ledgerScheme = mode; root.classList.toggle('dark', mode === 'dark')
    }, { theme, mode })
    const ratios = await page.evaluate(async () => {
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
      const rgba = (s: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = s; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data] }
      const over = (a: number[], b: number[]) => b.map((v, i) => a[i]! * a[3]! / 255 + v * (1 - a[3]! / 255))
      const lum = (c: number[]) => c.map(v => v / 255 <= .04045 ? v / 255 / 12.92 : ((v / 255 + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i]!, 0)
      return ['.report-summary .income', '.report-summary .expense', '.report-signed-axis', '.report-month-series span', '.report-signed-bar.is-positive', '.report-signed-bar.is-negative'].map(selector => {
        const e = document.querySelector(selector)!, bar = selector.includes('bar.is-'), layers: number[][] = []
        for (let n: Element | null = bar ? e.parentElement : e; n; n = n.parentElement) layers.unshift(rgba(getComputedStyle(n).backgroundColor))
        const bg = layers.reduce((b, a) => over(a, b), [255, 255, 255]), fg = rgba(getComputedStyle(e)[bar ? 'backgroundColor' : 'color'])
        const a = lum(over(fg, bg)), b = lum(bg)
        return { selector, ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05), minimum: bar ? 3 : 4.5 }
      })
    })
    for (const r of ratios) expect(r.ratio, `${theme}/${mode}/${r.selector}`).toBeGreaterThanOrEqual(r.minimum)
  }
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(before); expect(f.errors).toEqual([])
})

for (const width of [320, 390, 768, 1440]) test(`report four themes preserve amounts, requests and readable long content at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 1000 }); await page.emulateMedia({ reducedMotion: 'reduce' })
  const f = await setup(page, true); await page.goto('/#/report'); await expect(page.locator('.report-summary')).toBeVisible()
  await expect(page.locator('[data-asset-month]')).toHaveCount(12)
  const reads = f.requests.length
  for (const theme of ['classic', 'pearl-lilac', 'mist-blue', 'smoky-rose']) for (const mode of ['light', 'dark']) {
    await page.evaluate(({ theme, mode }) => {
      document.documentElement.dataset.ledgerTheme = theme; document.documentElement.dataset.ledgerScheme = mode
      document.documentElement.classList.toggle('dark', mode === 'dark')
      document.documentElement.style.colorScheme = mode
    }, { theme, mode })
    await expect(page.locator('.report-summary')).toContainText('¥9,876,543,110.12')
    const geometry = await page.evaluate(() => {
      const main = document.querySelector('main')!
      const overflow = [...document.querySelectorAll<HTMLElement>('.report-category-row,.report-summary,.report-asset-value,.report-month-row,.report-signed-axis')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className)
      return { page: document.documentElement.scrollWidth - innerWidth, main: main.scrollWidth - main.clientWidth, overflow }
    })
    expect(geometry).toEqual({ page: 0, main: 0, overflow: [] })
    const labels = await page.locator('.report-signed-slot > span').evaluateAll(nodes => nodes
      .filter(e => getComputedStyle(e).display !== 'none')
      .map(e => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right } }))
    for (let i = 1; i < labels.length; i++) expect(labels[i]!.left).toBeGreaterThanOrEqual(labels[i - 1]!.right)
    await page.locator('[data-asset-month]').first().focus(); await expect(page.locator('.report-asset-value')).toContainText('−¥9,876,543,210.12')
  }
  expect(f.requests.length).toBe(reads); expect(f.errors).toEqual([])
})

test('report 200 percent text remains within cards and preserves keyboard access', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 1000 }); const f = await setup(page, true)
  await page.goto('/#/report'); await expect(page.locator('.report-summary')).toBeVisible()
  await page.evaluate(() => {
    const nodes = [...document.querySelectorAll<HTMLElement>('main p, main strong, main span, main h2, main select, main button')]
    const sizes = nodes.map(n => parseFloat(getComputedStyle(n).fontSize))
    nodes.forEach((n, i) => { n.style.fontSize = `${sizes[i]! * 2}px` })
  })
  expect(await page.getByRole('main').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  for (const selector of ['.report-summary', '.report-category-row', '.report-asset-value', '.report-month-row']) {
    expect(await page.locator(selector).evaluateAll(nodes => nodes.some(e => e.scrollWidth > e.clientWidth + 1)), selector).toBe(false)
  }
  await page.locator('[data-asset-month]').last().focus(); await page.keyboard.press('Home')
  await expect(page.locator('[data-asset-month]').first()).toBeFocused(); expect(f.errors).toEqual([])
})

test('report empty year is explicit; CSV failure persists and retry exports selected year once', async ({ page }) => {
  const f = await setup(page); f.setEmpty(); f.failures.add('/export/transactions/csv')
  await page.goto('/#/report')
  await expect(page.getByRole('status').filter({ hasText: '2026 年暂无交易记录' })).toBeVisible()
  await page.getByRole('button', { name: '导出年度 CSV' }).click()
  await expect(page.getByRole('alert').filter({ hasText: '2026 年 CSV 导出失败' })).toBeVisible()
  f.failures.delete('/export/transactions/csv')
  const release = f.defer('/export/transactions/csv')
  await page.getByRole('button', { name: '重新导出' }).click()
  await expect(page.getByRole('button', { name: '导出年度 CSV' })).toBeDisabled()
  const download = page.waitForEvent('download'); release(); await download
  await expect(page.getByRole('button', { name: '重新导出' })).toHaveCount(0)
  expect(f.requests.filter(r => r.startsWith('/export/transactions/csv'))).toEqual([
    '/export/transactions/csv?start_date=2026-01-01&end_date=2026-12-31', '/export/transactions/csv?start_date=2026-01-01&end_date=2026-12-31',
  ])
  expect(f.errors).toEqual([])
})

test('changing year clears an export error belonging to the previous year', async ({ page }) => {
  const f = await setup(page); f.failures.add('/export/transactions/csv')
  await page.goto('/#/report'); await page.getByRole('button', { name: '导出年度 CSV' }).click()
  await expect(page.getByRole('alert').filter({ hasText: '2026 年 CSV 导出失败' })).toBeVisible()
  await page.getByRole('combobox', { name: '报告年份' }).selectOption('2025')
  await expect(page.locator('.report-summary')).toContainText('2025 年已记结余')
  await expect(page.getByRole('button', { name: '重新导出' })).toHaveCount(0)
  expect(f.errors).toEqual([])
})
