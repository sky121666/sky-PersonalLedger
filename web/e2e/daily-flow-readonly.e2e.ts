import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
import { openFunctions } from './fixtures/navigationDisplay'

// Use the existing origin; every API response is synthetic and unexpected writes
// are rejected by financeFixture before they can reach the development ledger.
async function setup(page: Page, width: number, theme: 'light' | 'dark') {
  await page.setViewportSize({ width, height: 900 })
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
  await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
  return financeFixture(page, 'top', { clock: false })
}

async function navigate(page: Page, name: string) {
  const button = page.getByRole('navigation', { name: '主导航', exact: true }).getByRole('button', { name, exact: true })
  if (await button.count()) await button.click()
  else await (await openFunctions(page)).getByRole('link', { name, exact: true }).click()
}

for (const [width, theme] of [[390, 'dark'], [1440, 'light']] as const) {
  for (const expired of [false, true]) {
    test(`an expired access request ${expired ? 'requires login only after refresh rejection' : 'refreshes and retries once'} at ${width}`, async ({ page }) => {
      const errors = await setup(page, width, theme)
      let refreshes = 0
      let deniedRequests = 0
      let successfulRetries = 0
      let accessExpired = false
      await page.route('**/api/v1/**', async route => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/v1/auth/refresh') {
          expect(route.request().method()).toBe('POST')
          refreshes++
          return route.fulfill(expired && refreshes > 1
            ? { status: 401, json: { code: 40103, message: 'Synthetic expired session' } }
            : { json: { code: 0, data: { access_token: `synthetic-access-${refreshes}`, expires_in: 900 } } })
        }
        if (route.request().method() !== 'GET') return route.fallback()
        if (path === '/api/v1/transactions' && accessExpired) {
          if (route.request().headers().authorization !== 'Bearer synthetic-access-2') {
            deniedRequests++
            return route.fulfill({ status: 401, json: { code: 40102, message: 'Synthetic expired access' } })
          }
          successfulRetries++
        }
        return route.fallback()
      })
      await page.goto('/#/')
      await expect(page.getByRole('button', { name: '首页卡片', exact: true })).toBeVisible()
      await expect(page.locator('[data-widget-id="transactions"]')).toContainText('家庭采购')
      expect(refreshes).toBe(1)
      accessExpired = true
      await navigate(page, '明细')
      if (expired) {
        await expect(page).toHaveURL(/#\/login\?reason=expired$/)
        await expect(page.getByRole('heading', { name: '欢迎回来', exact: true })).toBeVisible()
        await expect(page.getByText('登录已过期，请重新登录', { exact: true }).first()).toBeVisible()
      } else {
        await expect(page).toHaveURL(/#\/transactions$/)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('账单明细')
        await expect(page.locator('.transactions-page .transaction-row')).toHaveCount(1)
      }
      expect(refreshes).toBe(2)
      expect(deniedRequests).toBe(1)
      expect(successfulRetries).toBe(expired ? 0 : 1)
      expect(errors).toEqual([])
    })
  }

  test(`a missing session and rejected password keep a recoverable login at ${width}`, async ({ page }) => {
    const errors = await setup(page, width, theme)
    let loggedIn = false
    let logins = 0
    await page.route('**/api/v1/auth/refresh', route => route.fulfill({
      status: 401, json: { code: 40103, message: 'Synthetic missing cookie' },
    }))
    await page.route('**/api/v1/auth/login', route => {
      expect(route.request().method()).toBe('POST')
      logins++
      loggedIn = logins > 1
      return route.fulfill(loggedIn
        ? { json: { code: 0, data: { access_token: 'synthetic-login', expires_in: 900 } } }
        : { status: 401, json: { code: 40100, message: 'Synthetic rejected password' } })
    })
    await page.goto('/#/accounts')
    await expect(page).toHaveURL(/#\/login$/)
    const password = page.getByLabel('密码', { exact: true })
    await password.fill('synthetic-invalid-password')
    await page.getByRole('button', { name: '解锁', exact: true }).click()
    await expect(page.getByText('密码错误，请重试', { exact: true })).toBeVisible()
    await expect(password).toHaveValue('')
    await expect(page).toHaveURL(/#\/login$/)
    await password.fill('synthetic-valid-password')
    await page.getByRole('button', { name: '解锁', exact: true }).click()
    await expect(page.getByRole('button', { name: '首页卡片', exact: true })).toBeVisible()
    expect(loggedIn).toBe(true)
    expect(logins).toBe(2)
    expect(errors).toEqual([])
  })
}

for (const width of [390, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`month-specific statistics recover from failure without old results at ${width} ${theme}`, async ({ page }, info) => {
    const errors = await setup(page, width, theme)
    let failed = true
    const queries: string[] = []
    await page.route('**/api/v1/statistics/**', async route => {
      if (route.request().method() !== 'GET') return route.fallback()
      const url = new URL(route.request().url())
      const month = url.searchParams.get('month')!
      const path = url.pathname.split('/').pop()
      queries.push(`${path}:${month}`)
      if (month === '2026-10' && failed) return route.fulfill({ status: 503, json: { message: 'Synthetic statistics outage' } })
      const amount = month === '2026-09' ? 120 : month === '2026-10' ? 330 : 0
      let data: unknown
      if (path === 'overview') data = { income: amount * 3, expense: amount, balance: amount * 2, income_change: 0, expense_change: 0, daily_average: amount / 30, transaction_count: amount ? 1 : 0 }
      else if (path === 'categories') data = { total: amount, items: amount ? [{ category_id: month === '2026-09' ? 'food' : 'travel', category_name: month === '2026-09' ? '餐饮' : '交通', icon: 'car', color: '#007aff', amount, count: 1, percentage: 100 }] : [] }
      else if (path === 'trend') data = { total_income: amount * 3, total_expense: amount, items: amount ? [{ date: `${month}-15`, income: amount * 3, expense: amount, balance: amount * 2 }] : [] }
      else return route.fallback()
      return route.fulfill({ json: { code: 0, data } })
    })
    await page.route(/\/api\/v1\/transactions(?:\?|$)/, async route => {
      if (route.request().method() !== 'GET') return route.fallback()
      const query = new URL(route.request().url()).searchParams
      if (query.get('scope') !== 'statistics') return route.fallback()
      const september = query.get('start_date') === '2026-09-01'
      const month = september ? '2026-09' : '2026-10'
      const categoryId = september ? 'food' : 'travel'
      const matches = query.get('start_date') === `${month}-01`
        && query.get('end_date') === `${month}-${september ? '30' : '31'}`
        && query.get('category_id') === categoryId && query.get('type') === 'expense'
      const amount = matches ? september ? 120 : 330 : 0
      const list = matches ? [{
        id: `synthetic-${month}`, type: 'expense', amount, account_id: 'bank',
        account: { id: 'bank', name: '日常银行卡' }, category_id: categoryId,
        category: { id: categoryId, name: september ? '餐饮' : '交通' },
        transaction_date: `${month}-15T12:00:00+08:00`, source: 'manual',
        remark: september ? '九月餐饮' : '十月交通', tags: '[]', attachments: '',
      }] : []
      return route.fulfill({ json: { code: 0, data: {
        list, total: list.length, page: 1, page_size: 20,
        summary: { income: 0, expense: amount, net: -amount },
      } } })
    })
    await page.goto('/#/statistics?month=2026-09&type=expense')
    await expect(page.locator('.statistics-summary')).toContainText('120.00')
    await expect(page.getByRole('link', { name: '查看餐饮支出明细', exact: true })).toContainText('120.00')
    await page.getByRole('button', { name: '下个月', exact: true }).click()
    await expect(page).toHaveURL(/month=2026-10/)
    const failure = page.getByRole('alert').filter({ hasText: '统计加载失败' })
    await expect(failure).toContainText('2026年10月统计加载失败')
    await expect(page.locator('.statistics-summary')).not.toContainText('120.00')
    await expect(page.locator('.statistics-category-row')).toHaveCount(0)
    await expect(page.getByText('2026年10月暂无支出数据', { exact: true })).toHaveCount(0)
    await page.screenshot({ path: info.outputPath(`statistics-failure-${width}-${theme}.png`) })
    failed = false
    await page.getByRole('button', { name: '重新加载统计', exact: true }).click()
    await expect(page.locator('.statistics-summary')).toContainText('330.00')
    await expect(failure).toHaveCount(0)
    const category = page.getByRole('link', { name: '查看交通支出明细', exact: true })
    await expect(category).toContainText('330.00')
    const target = new URL((await category.getAttribute('href'))!, 'http://fixture.invalid')
    const filter = new URLSearchParams(target.hash.split('?')[1])
    expect(filter.get('start_date')).toBe('2026-10-01')
    expect(filter.get('end_date')).toBe('2026-10-31')
    expect(filter.get('category_id')).toBe('travel')
    await category.click()
    await expect(page.getByLabel('筛选总额')).toContainText('支出 330.00')
    await expect(page.locator('.transaction-row')).toHaveCount(1)
    await page.getByRole('button', { name: '返回统计', exact: true }).click()
    await expect(page).toHaveURL(/month=2026-10/)
    await page.reload()
    await expect(page.locator('.statistics-summary')).toContainText('330.00')
    await page.getByRole('button', { name: '上个月', exact: true }).click()
    await expect(page.locator('.statistics-summary')).toContainText('120.00')
    await page.getByRole('link', { name: '查看餐饮支出明细', exact: true }).click()
    await expect(page.getByLabel('筛选总额')).toContainText('支出 120.00')
    await expect(page.locator('.transaction-row')).toHaveCount(1)
    await page.getByRole('button', { name: '返回统计', exact: true }).click()
    await expect(page).toHaveURL(/month=2026-09/)
    await page.getByRole('button', { name: '上个月', exact: true }).click()
    await expect(page).toHaveURL(/month=2026-08/)
    await expect(page.getByText('2026年8月暂无支出数据', { exact: true })).toBeVisible()
    await expect(failure).toHaveCount(0)
    await expect(page.locator('.statistics-summary')).toContainText('0.00')
    for (const month of ['2026-08', '2026-09', '2026-10']) {
      for (const path of ['overview', 'categories', 'trend']) expect(queries).toContain(`${path}:${month}`)
    }
    expect(errors).toEqual([])
  })

  test(`home and common navigation form a readable core-page round trip at ${width} ${theme}`, async ({ page }, info) => {
    const errors = await setup(page, width, theme)
    let ledgerFailure = true
    await page.route('**/api/v1/account-logs**', route => {
      if (route.request().method() !== 'GET') return route.fallback()
      return ledgerFailure
        ? route.fulfill({ status: 503, json: { message: 'Synthetic account log outage' } })
        : route.fulfill({ json: { code: 0, data: { list: [], total: 0, page: 1, page_size: 20 } } })
    })
    await page.goto('/#/')
    await page.locator('[data-widget-id="transactions"]').getByRole('button', { name: '查看详情', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('账单明细')
    await expect(page.locator('.transaction-row')).toHaveCount(1)
    await navigate(page, '统计')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('统计分析')
    await navigate(page, '预算')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('预算管理')
    await navigate(page, '账户')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('账户')
    await expect(page.getByRole('alert')).toContainText('流水暂时无法加载')
    await expect(page.getByRole('navigation', { name: '主导航', exact: true })).toBeVisible()
    ledgerFailure = false
    await page.getByRole('button', { name: '重新加载流水', exact: true }).click()
    await expect(page.getByRole('heading', { name: '暂无余额流水', exact: true })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('heading', { name: '暂无余额流水', exact: true })).toBeVisible()
    await navigate(page, '首页')
    await expect(page.getByRole('button', { name: '首页卡片', exact: true })).toBeVisible()
    expect(await page.locator('.workspace-content').evaluate(element => element.scrollTop)).toBe(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath(`core-home-${width}-${theme}.png`) })
    expect(errors).toEqual([])
  })
}
