import { expect, test, type Page, type TestInfo } from '@playwright/test'
import type { AssetTrend, YearlyReport } from '../src/contracts/generated/model'
import { financeFixture } from './fixtures/financeApp'

test.use({ serviceWorkers: 'block' })

const reportPath = '/export/report/yearly'
const assetPath = '/statistics/asset-trend'
const statisticsPaths = ['/statistics/overview', '/statistics/categories', '/statistics/trend']

async function setup(page: Page, theme: 'light' | 'dark') {
  const errors = await financeFixture(page, 'top', { clock: false })
  await page.clock.install({ time: new Date('2026-11-05T04:00:00Z') })
  await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
  const requests: { method: string; path: string; query: Record<string, string>; status: number }[] = []
  const failures = new Set<string>()
  const deferredReads = new Map<string, Promise<void>>()
  const customReads = new Set(['/export/years', reportPath, assetPath, ...statisticsPaths])
  const sharedReads = new Set([
    '/auth/status', '/auth/profile', '/accounts', '/net-worth', '/account-logs', '/categories',
    '/tags', '/templates', '/reminders', '/debt/operations', '/transactions', '/transactions/transaction',
    '/family/members', '/family/summary', '/family/statistics', '/budgets', '/budgets/summary',
    '/debt/capabilities', '/debt/plans', '/debt/summary', '/lendings/summary', '/inventory',
    '/ai/providers', '/ai/reports'
  ])
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace('/api/v1', '')
    const method = route.request().method()
    const request = { method, path, query: Object.fromEntries(url.searchParams), status: 200 }
    requests.push(request)
    const origin = new URL(process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550').origin
    if (url.origin === origin && url.pathname.startsWith('/api/v1/')) {
      if (method === 'POST' && path === '/auth/refresh') return route.fallback()
      if (method === 'GET' && sharedReads.has(path)) return route.fallback()
      if (method === 'GET' && customReads.has(path)) {
        const failed = failures.has(path)
        const gate = deferredReads.get(path)
        deferredReads.delete(path)
        if (gate) await gate
        if (failed) {
          request.status = 503
          return route.fulfill({ status: 503, json: { code: 503, message: `合成读取失败：${path}` } })
        }
        let data: unknown
        if (path === '/export/years') data = { years: [2026, 2025] }
        else if (path === reportPath) {
          const year = Number(url.searchParams.get('year'))
          const income = year === 2026 ? 10000.5 : 8000
          const expense = year === 2026 ? 2200.25 : 3000
          data = {
            year, total_income: income, total_expense: expense, net_savings: income - expense,
            savings_rate: (income - expense) / income * 100,
            monthly_data: Array.from({ length: 12 }, (_, index) => ({
              month: `${year}-${String(index + 1).padStart(2, '0')}`,
              income: index === 9 ? income : 0, expense: index === 9 ? expense : 0,
              balance: index === 9 ? income - expense : 0
            })),
            top_expenses: [{ category_id: 'food', category_name: '餐饮', category_icon: 'utensils', amount: expense, percentage: 100, count: 3 }],
            top_incomes: [{ category_id: 'salary', category_name: '工资', category_icon: 'wallet', amount: income, percentage: 100, count: 1 }],
            transaction_count: 4, average_expense: Number((expense / 12).toFixed(2)),
            average_income: Number((income / 12).toFixed(2)), max_expense_month: `${year}-10`,
            min_expense_month: `${year}-01`, best_savings_month: `${year}-10`,
            max_single_expense: expense, max_expense_remark: '合成年度支出', active_days: 2,
            daily_avg_expense: Number((expense / 365).toFixed(2))
          } satisfies YearlyReport
        } else if (path === assetPath) {
          data = {
            items: [
              { month: '2026-09', total_assets: 2799.5, total_debts: 3000, net_worth: -200.5, month_income: 0, month_expense: 200.5 },
              { month: '2026-10', total_assets: 8000, total_debts: 3000, net_worth: 5000, month_income: 6000, month_expense: 799.5 },
              { month: '2026-11', total_assets: 9340, total_debts: 3000, net_worth: 6340, month_income: 2000, month_expense: 660 }
            ],
            current_assets: 9340, current_debts: 3000, current_net_worth: 6340
          } satisfies AssetTrend
        } else {
          const month = url.searchParams.get('month') || '2026-11'
          const empty = ['2026-08', '2026-09'].includes(month)
          const income = empty ? 0 : 8000.25
          const expense = empty ? 0 : 1200.75
          if (path === '/statistics/overview') data = {
            income, expense, balance: income - expense, income_change: 0, expense_change: 0,
            daily_average: empty ? 0 : 38.73, transaction_count: empty ? 0 : 4
          }
          else if (path === '/statistics/categories') {
            const incoming = url.searchParams.get('type') === 'income'
            const amount = incoming ? income : expense
            data = { total: amount, items: empty ? [] : [{
              category_id: incoming ? 'salary' : 'food', category_name: incoming ? '工资' : '餐饮',
              icon: incoming ? 'wallet' : 'utensils', color: '#007aff', amount, percentage: 100,
              count: incoming ? 1 : 3
            }] }
          } else data = { total_income: income, total_expense: expense, items: empty ? [] : [{
            date: `${month}-10`, income, expense, balance: income - expense
          }] }
        }
        return route.fulfill({ json: { code: 0, data } })
      }
    }
    request.status = 0
    errors.push(`Undeclared API request: ${method} ${url.href}`)
    return route.abort('blockedbyclient')
  })
  return {
    errors, requests,
    count: (path: string) => requests.filter(request => request.method === 'GET' && request.path === path).length,
    fail: (path: string, failed: boolean) => { if (failed) failures.add(path); else failures.delete(path) },
    deferNextRead: (path: string) => {
      let release!: () => void
      deferredReads.set(path, new Promise<void>(resolve => { release = resolve }))
      return release
    }
  }
}

async function verifyEvidence(page: Page, info: TestInfo, fixture: Awaited<ReturnType<typeof setup>>) {
  expect(fixture.errors).toEqual([])
  expect(fixture.requests.filter(request => request.method !== 'GET'
    && !(request.method === 'POST' && request.path === '/auth/refresh'))).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  expect(await page.getByRole('main').evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  await info.attach('analysis-api-evidence', {
    body: JSON.stringify({ requests: fixture.requests, errors: fixture.errors }, null, 2),
    contentType: 'application/json'
  })
}

for (const width of [390, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`F14 annual results remain readable during independent net-worth failure and retry ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: theme })
    const fixture = await setup(page, theme)
    fixture.fail(assetPath, true)
    await page.goto('/#/report')
    const summary = page.locator('.report-summary')
    const asset = page.getByRole('region', { name: '账户净值走势', exact: true })
    await expect(summary).toContainText('2026 年已记结余')
    await expect(summary).toContainText('¥7,800.25')
    await expect(summary).toContainText('¥10,000.50')
    await expect(summary).toContainText('¥2,200.25')
    await expect(asset.getByRole('alert')).toContainText('账户净值走势加载失败。尚无可用结果。')
    await expect(page.getByRole('alert').filter({ hasText: '年报告加载失败' })).toHaveCount(0)
    await expect(asset).not.toContainText('暂无账户余额记录')
    await expect(asset.locator('.report-signed-chart, .report-asset-value')).toHaveCount(0)
    expect(fixture.count(reportPath)).toBe(1)
    expect(fixture.count(assetPath)).toBe(1)
    await page.screenshot({ path: info.outputPath('annual-readable-net-worth-failed.png'), fullPage: true })

    fixture.fail(assetPath, false)
    const release = fixture.deferNextRead(assetPath)
    await asset.getByRole('button', { name: '重新加载净值走势', exact: true }).click()
    await expect(asset).toHaveAttribute('aria-busy', 'true')
    await expect(asset.getByRole('status')).toContainText('正在加载账户净值走势…')
    await expect(summary).toContainText('¥7,800.25')
    expect(fixture.count(reportPath)).toBe(1)
    await expect.poll(() => fixture.count(assetPath)).toBe(2)
    await page.mouse.move(0, 0)
    release()
    await expect(asset.getByRole('group', { name: '账户净值走势，正值向上，负值向下', exact: true })).toBeVisible()
    await expect(asset.locator('.report-asset-value')).toContainText('¥6,340.00')
    await expect(asset.getByRole('button', { name: '2026-09 账户净值 -200.50 元', exact: true })).toBeVisible()
    await expect(asset.getByRole('alert')).toHaveCount(0)
    await expect(asset).toHaveAttribute('aria-busy', 'false')
    await page.getByRole('combobox', { name: '报告年份', exact: true }).selectOption('2025')
    await expect(summary).toContainText('2025 年已记结余')
    await expect(summary).toContainText('¥5,000.00')
    await expect(asset).toContainText('最近 12 个月')
    await expect(asset).toContainText('不随报告年份变化')
    await page.mouse.move(0, 0)
    const negativeMonth = asset.getByRole('button', { name: '2026-09 账户净值 -200.50 元', exact: true })
    await negativeMonth.focus()
    await expect(asset.locator('.report-asset-value')).toContainText('2026-09 账户净值')
    await expect(asset.locator('.report-asset-value')).toContainText('−¥200.50')
    await negativeMonth.press('Escape')
    await expect(asset.locator('.report-asset-value')).toContainText('¥6,340.00')
    expect(fixture.count(assetPath)).toBe(2)
    expect(fixture.count(reportPath)).toBe(2)
    expect(fixture.requests.filter(request => request.path === assetPath).map(request => request.query.months)).toEqual(['12', '12'])
    await page.screenshot({ path: info.outputPath('net-worth-recovered-independent-year.png'), fullPage: true })
    await verifyEvidence(page, info, fixture)
  })

  test(`F14 net worth remains readable during independent annual failure and retry ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: theme })
    const fixture = await setup(page, theme)
    fixture.fail(reportPath, true)
    await page.goto('/#/report')
    const summary = page.locator('.report-summary')
    const asset = page.getByRole('region', { name: '账户净值走势', exact: true })
    await expect(page.getByRole('alert').filter({ hasText: '2026 年报告加载失败' })).toContainText('尚无可用结果。')
    await expect(summary).toHaveCount(0)
    await expect(asset.locator('.report-asset-value')).toContainText('¥6,340.00')
    await expect(asset.getByRole('group', { name: '账户净值走势，正值向上，负值向下', exact: true })).toBeVisible()
    await expect(asset.getByRole('alert')).toHaveCount(0)
    expect(fixture.count(assetPath)).toBe(1)
    await page.screenshot({ path: info.outputPath('net-worth-readable-annual-failed.png'), fullPage: true })

    fixture.fail(reportPath, false)
    const release = fixture.deferNextRead(reportPath)
    await page.getByRole('button', { name: '重新加载报告', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: '2026 年报告' })).toContainText('正在加载')
    await expect(asset.locator('.report-asset-value')).toContainText('¥6,340.00')
    expect(fixture.count(assetPath)).toBe(1)
    await expect.poll(() => fixture.count(reportPath)).toBe(2)
    await page.mouse.move(0, 0)
    release()
    await expect(summary).toContainText('2026 年已记结余')
    await expect(summary).toContainText('¥7,800.25')
    await expect(page.getByRole('alert').filter({ hasText: '年报告加载失败' })).toHaveCount(0)

    fixture.fail(reportPath, true)
    await page.getByRole('combobox', { name: '报告年份', exact: true }).selectOption('2025')
    await expect(page.getByRole('alert').filter({ hasText: '2025 年报告加载失败' })).toBeVisible()
    await expect(summary).toHaveCount(0)
    await expect(page.getByRole('main')).not.toContainText('2026 年已记结余')
    await expect(asset.locator('.report-asset-value')).toContainText('¥6,340.00')
    fixture.fail(reportPath, false)
    await page.getByRole('button', { name: '重新加载报告', exact: true }).click()
    await expect(summary).toContainText('2025 年已记结余')
    await expect(summary).toContainText('¥5,000.00')
    await expect(page.getByRole('alert').filter({ hasText: '年报告加载失败' })).toHaveCount(0)
    expect(fixture.count(assetPath)).toBe(1)
    expect(fixture.requests.filter(request => request.path === reportPath).map(request => request.query.year)).toEqual(['2026', '2026', '2025', '2025'])
    await page.screenshot({ path: info.outputPath('annual-recovered-net-worth-retained.png'), fullPage: true })
    await verifyEvidence(page, info, fixture)
  })

  test(`F11 F51 historical months distinguish compact empty, loading and failed statistics ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: theme })
    const fixture = await setup(page, theme)
    await page.goto('/#/statistics?month=2026-10&type=expense')
    const main = page.getByRole('main')
    const summary = page.locator('.statistics-summary')
    const chart = page.locator('.statistics-chart-card')
    await expect(main).toContainText('2026年10月')
    await expect(summary.getByText('所选月总支出', { exact: true })).toBeVisible()
    await expect(summary).toContainText('¥1,200.75')
    await expect(summary).toContainText('¥8,000.25')
    await expect(summary).toContainText('¥6,799.50')
    await expect(main).not.toContainText('本月总支出')
    await expect(main).not.toContainText('本月暂无数据')
    await expect(chart.getByRole('group', { name: '2026年10月已记收支日期', exact: true })).toBeVisible()
    await expect(chart.getByRole('link', { name: '查看10月10日支出明细' })).toHaveAttribute('href', /start_date=2026-10-10/)
    await expect(page.getByRole('link', { name: '查看餐饮支出明细', exact: true })).toContainText('1,200.75')
    await page.screenshot({ path: info.outputPath('historical-month-populated.png'), fullPage: true })

    await page.getByRole('button', { name: '下个月', exact: true }).click()
    await expect(page).toHaveURL(/month=2026-11/)
    await expect(main).toContainText('2026年11月')
    await expect(page.getByRole('button', { name: '下个月', exact: true })).toBeDisabled()
    await page.getByRole('button', { name: '上个月', exact: true }).click()
    await expect(page).toHaveURL(/month=2026-10/)
    await page.getByRole('group', { name: '分类类型' }).getByRole('button', { name: '收入', exact: true }).click()
    await expect(page.getByRole('link', { name: '查看工资收入明细', exact: true })).toContainText('8,000.25')
    await page.getByRole('button', { name: '上个月', exact: true }).click()
    await expect(page).toHaveURL(/month=2026-09/)
    await expect(chart.getByRole('status')).toHaveText('2026年9月暂无已记收支')
    await expect(main.getByText('2026年9月暂无收入数据', { exact: true })).toBeVisible()
    await expect(summary.locator('strong')).toHaveText(['¥0.00', '¥0.00', '¥0.00'])
    await expect(chart.locator('.statistics-yaxis, .statistics-trend-plot, .statistics-legend, [role="tooltip"]')).toHaveCount(0)
    await expect(page.locator('.statistics-ring-details, .statistics-category-row')).toHaveCount(0)
    expect((await chart.boundingBox())!.height).toBeLessThan(240)
    await expect(main.getByRole('alert')).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('historical-month-compact-empty.png'), fullPage: true })

    for (const path of statisticsPaths) fixture.fail(path, true)
    const release = fixture.deferNextRead('/statistics/overview')
    await page.getByRole('button', { name: '上个月', exact: true }).click()
    await expect(chart.getByRole('status')).toHaveText('统计加载中…')
    await expect(chart).not.toContainText('暂无已记收支')
    release()
    await expect(main.getByRole('alert')).toContainText('2026年8月统计加载失败。尚无该查询的可用数据。')
    await expect(chart.getByRole('status')).toHaveText('收支趋势暂不可用，请重新加载统计。')
    await expect(main.getByText('分类数据暂不可用', { exact: true })).toBeVisible()
    await expect(main).not.toContainText('2026年8月暂无')
    await expect(summary.locator('strong')).toHaveText(['¥—', '¥—', '¥—'])
    await page.screenshot({ path: info.outputPath('historical-month-failed-not-empty.png'), fullPage: true })

    for (const path of statisticsPaths) fixture.fail(path, false)
    await page.getByRole('button', { name: '重新加载统计', exact: true }).click()
    await expect(chart.getByRole('status')).toHaveText('2026年8月暂无已记收支')
    await expect(main.getByText('2026年8月暂无收入数据', { exact: true })).toBeVisible()
    await expect(summary.locator('strong')).toHaveText(['¥0.00', '¥0.00', '¥0.00'])
    await expect(main.getByRole('alert')).toHaveCount(0)
    await expect(chart.locator('.statistics-yaxis, .statistics-trend-plot, .statistics-legend')).toHaveCount(0)
    expect((await chart.boundingBox())!.height).toBeLessThan(240)
    expect(fixture.requests.filter(request => statisticsPaths.includes(request.path))
      .every(request => /^2026-(08|09|10|11)$/.test(request.query.month || '')
        || (request.path === '/statistics/trend' && request.query.month === '2026-07'))).toBe(true)
    expect(fixture.requests.filter(request => request.path === '/statistics/categories')
      .some(request => request.query.month === '2026-09' && request.query.type === 'income')).toBe(true)
    await page.screenshot({ path: info.outputPath('historical-month-recovered-empty.png'), fullPage: true })
    await verifyEvidence(page, info, fixture)
  })
}
