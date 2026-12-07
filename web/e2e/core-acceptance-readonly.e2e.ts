import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

const origin = new URL(process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550').origin
test.use({ serviceWorkers: 'block' })
test.beforeEach(() => {
  test.skip(Boolean(process.env.LEDGER_WEB_E2E_DIST_DIR),
    '核心 fixture 使用应用路由，生产 dist 资产由独立产物套件验证')
})

async function fixture(page: Page, failTags = false, loseFirstResponse = false) {
  const errors = await financeFixture(page, 'rail', { contextRoutes: true })
  const blocked: string[] = [], reads: string[] = [], writes: Record<string, unknown>[] = []
  const allowed = new Set(['auth/status', 'auth/profile', 'accounts', 'categories', 'tags', 'family/members',
    'transactions', 'templates', 'budgets', 'budgets/summary', 'statistics/overview', 'statistics/categories',
    'statistics/trend', 'net-worth', 'account-logs', 'debt/capabilities', 'debt/plans', 'debt/summary',
    'lendings/summary', 'reminders', 'inventory', 'account-logs/account/bank'].map(path => `/api/v1/${path}`))
  let saved: Record<string, unknown> | null = null
  let tagsFailed = failTags
  // Registered last, on the entire context: undeclared API/other-origin/XHR never
  // reaches the network; the only business write is fulfilled here in memory.
  await page.context().route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), method = request.method()
    const path = url.pathname
    if (url.origin === origin && method === 'POST' && path === '/api/v1/transactions') {
      const payload = request.postDataJSON()
      writes.push(payload)
      saved = { ...payload, id: 'core-created', source: 'manual', edit_version: 'core-v1',
        account: { id: 'bank', name: '日常银行卡', type: 'bank_card' },
        category: { id: 'food', name: '餐饮', icon: 'utensils', color: '#007aff' } }
      if (loseFirstResponse && writes.length === 1) return route.abort('connectionreset')
      return route.fulfill({ json: { code: 0, data: saved } })
    }
    if (url.origin === origin && method === 'POST' && path === '/api/v1/auth/refresh') return route.fallback()
    if (url.origin === origin && method === 'GET' && allowed.has(path)) {
      reads.push(path + url.search)
      if (path === '/api/v1/tags' && tagsFailed) {
        return route.fulfill({ status: 503, json: { code: 50300, message: 'Fixture tags unavailable' } })
      }
      if (saved) {
        let data: unknown
        if (path === '/api/v1/transactions') data = { list: [saved], total: 1, page: 1, page_size: 20 }
        if (path === '/api/v1/accounts') data = {
          list: [{ id: 'bank', name: '日常银行卡', type: 'bank_card', icon: '', color: '#007aff',
            initial_balance: 8800, current_balance: 8787.66, total_paid: 0, sort_order: 0, is_archived: false },
          { id: 'card', name: '家庭信用卡', type: 'credit', initial_balance: 2460, current_balance: 2460, total_paid: 0, is_archived: false, debt_tracking_mode: 'managed' }],
          total_assets: 8787.66, total_liabilities: 2460, net_assets: 6327.66,
        }
        if (path === '/api/v1/budgets') data = {
          total_budget: { id: 'total', category_id: null, amount: 6000, period: 'monthly', alert_threshold: 80,
            is_active: true, spent: 1212.34, remaining: 4787.66, percentage: 20.2057, scope_basis: 'current_settings_trial', latest_revision: 0 },
          category_budgets: [{ id: 'food-budget', category_id: 'food', category_name: '餐饮', amount: 2000,
            period: 'monthly', is_active: true, spent: 1212.34, remaining: 787.66, percentage: 60.617,
            scope_basis: 'current_settings_trial', latest_revision: 0 }], member_budgets: [],
          metadata: { contract_version: 1, month: url.searchParams.get('month'), current_month: '2026-10',
            next_month: '2026-11', month_timezone: 'Asia/Shanghai', month_utc_offset_seconds: 28800,
            month_timezone_basis: 'server_local', unknown_scope_count: 0 },
        }
        if (path === '/api/v1/budgets/summary') data = { total_amount: 6000, total_spent: 1212.34, percentage: 20.2057, daily_available: 1595.89, days_remaining: 3, over_budget_categories: [] }
        if (path === '/api/v1/statistics/overview') data = { income: 8000, expense: 1212.34, balance: 6787.66, transaction_count: 11 }
        if (path === '/api/v1/net-worth') data = {
          contract_version: 1, scope: 'current_confirmed_financial', as_of: '2026-10-28T04:00:00Z',
          account_assets: 8787.66, account_liabilities: 2460, account_net_assets: 6327.66,
          confirmed_receivable: 0, confirmed_payable: 0, confirmed_net_worth: 6327.66,
          extended_net_worth: 6327.66, coverage: 'complete', pending_count: 0, account_component_count: 1,
          candidates: [], representation_targets: [],
        }
        if (data) return route.fulfill({ json: { code: 0, data } })
      }
      return route.fallback()
    }
    const asset = method === 'GET' && !['fetch', 'xhr'].includes(request.resourceType())
      && (['/', '/index.html', '/favicon.svg', '/manifest.json'].includes(path)
        || ['/src/', '/@vite/', '/@fs/', '/@id/', '/node_modules/', '/assets/'].some(prefix => path.startsWith(prefix)))
    if (url.origin === origin && asset) return route.fallback()
    blocked.push(`${method} ${url.href}`)
    return route.abort('blockedbyclient')
  })
  await page.addInitScript(() => {
    if (!localStorage.getItem('theme')) localStorage.setItem('theme', 'light')
  })
  return { errors, blocked, reads, writes, recoverTags() { tagsFailed = false } }
}

async function go(page: Page, hash: string, heading: string) {
  await page.evaluate(hash => { location.hash = hash }, hash)
  await expect(page.getByRole('heading', { name: heading, level: 1, exact: true })).toBeVisible()
}

test('隔离 fixture 拒绝未声明请求和绕过 API 前缀的业务写入', async ({ page }) => {
  const state = await fixture(page)
  await page.goto('/#/transactions')
  await expect(page.locator('.transaction-row')).toHaveCount(1)
  const probes = [
    ['/api/v1/unknown', 'GET'], ['/api/v1/accounts', 'POST'], ['/api/v1/transactions/unknown', 'DELETE'],
    ['/api/v2/transactions', 'POST'], ['/unmapped-business-write', 'POST'],
    ['http://127.0.0.1:30551/api/v1/transactions', 'POST'],
  ]
  for (const [url, method] of probes) {
    expect(await page.evaluate(async ({ url, method }) => {
      try { await fetch(url!, { method }); return 'escaped' } catch { return 'blocked' }
    }, { url, method })).toBe('blocked')
  }
  expect(state.blocked).toHaveLength(probes.length)
  expect(state.writes).toEqual([])
  expect(state.errors).toEqual([])
})

for (const width of [320, 390, 768, 1440]) {
  test(`核心任务保存后明细、账户与同月预算回读 ${width}`, async ({ page }, info) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const state = await fixture(page)
    await page.goto('/#/budgets')
    await expect(page.getByRole('heading', { name: '预算管理', level: 1, exact: true })).toBeVisible()
    await expect(page.getByText('剩余 ¥4,800', { exact: true })).toBeVisible()
    await go(page, '/accounts', '账户')
    await expect(page.getByText('8,800.00', { exact: false }).first()).toBeVisible()
    await go(page, '/transactions', '账单明细')
    await expect(page.locator('.transaction-row')).toHaveCount(1)
    const prefs = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage)
      .filter(k => k === 'theme' || k.includes('appearance') || k.includes('workspace:')).map(k => [k, localStorage.getItem(k)])))
    const start = performance.now()
    await page.getByRole('button', { name: '记一笔', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '新增交易', exact: true })
    await dialog.locator('#transaction-amount').fill('12.34')
    await dialog.getByRole('button', { name: '选择餐饮分类', exact: true }).click()
    await dialog.locator('#transaction-account').selectOption('bank')
    await dialog.locator('#transaction-remark').fill('核心链路验收午餐')
    await dialog.getByRole('button', { name: '保存记录', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: '查看交易 核心链路验收午餐', exact: true })).toBeVisible()
    expect(state.writes).toEqual([expect.objectContaining({ amount: 12.34, type: 'expense', account_id: 'bank', category_id: 'food', remark: '核心链路验收午餐', idempotency_key: expect.any(String) })])
    expect(String(state.writes[0]!.idempotency_key).length).toBeGreaterThan(10)
    await page.screenshot({ path: info.outputPath(`transactions-${width}.png`), fullPage: true })
    await go(page, '/accounts', '账户')
    await expect(page.getByText('8,787.66', { exact: false }).first()).toBeVisible()
    await page.screenshot({ path: info.outputPath(`accounts-${width}.png`), fullPage: true })
    await go(page, '/budgets', '预算管理')
    await expect(page.getByText('1,212.34', { exact: false }).first()).toBeVisible()
    await expect(page.getByText('4,787.66', { exact: false }).first()).toBeVisible()
    expect(state.reads.filter(path => path.startsWith('/api/v1/budgets?'))).toHaveLength(2)
    await page.screenshot({ path: info.outputPath(`budgets-${width}.png`), fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await page.evaluate(() => Object.fromEntries(Object.keys(localStorage)
      .filter(k => k === 'theme' || k.includes('appearance') || k.includes('workspace:')).map(k => [k, localStorage.getItem(k)])))).toEqual(prefs)
    await info.attach('core-task-evidence', { contentType: 'application/json', body: JSON.stringify({
      reads: state.reads, writes: state.writes, blocked: state.blocked, errors: state.errors,
      automationWallMs: performance.now() - start,
    }) })
    expect(state.blocked).toEqual([])
    expect(state.errors).toEqual([])
  })
}

test('选项单来源失败重试保留表单，不重读成功来源，键盘取消恢复焦点', async ({ page }, info) => {
  const state = await fixture(page, true)
  await page.goto('/#/transactions')
  const trigger = page.getByRole('button', { name: '记一笔', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '新增交易', exact: true })
  await expect(dialog.getByRole('alert')).toContainText('标签加载失败')
  await dialog.locator('#transaction-amount').fill('12.34')
  await dialog.locator('#transaction-remark').fill('来源重试仍保留')
  const accountReads = state.reads.filter(path => path.startsWith('/api/v1/accounts')).length
  const categoryReads = state.reads.filter(path => path.startsWith('/api/v1/categories')).length
  state.recoverTags()
  await dialog.getByRole('button', { name: '重试标签', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(dialog.locator('#transaction-amount')).toHaveValue('12.34')
  await expect(dialog.locator('#transaction-remark')).toHaveValue('来源重试仍保留')
  expect(state.reads.filter(path => path.startsWith('/api/v1/accounts')).length).toBe(accountReads)
  expect(state.reads.filter(path => path.startsWith('/api/v1/categories')).length).toBe(categoryReads)
  await page.keyboard.press('Escape')
  const discard = page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true })
  await expect(discard).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(discard).toHaveCount(0)
  await expect(dialog.locator('#transaction-remark')).toHaveValue('来源重试仍保留')
  await page.keyboard.press('Escape')
  await discard.getByRole('button', { name: '放弃修改', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await info.attach('option-retry-evidence', { contentType: 'application/json', body: JSON.stringify(state) })
  expect(state.writes).toEqual([])
  expect(state.blocked).toEqual([])
  expect(state.errors).toEqual([])
})

test('丢响应刷新后仍确认原请求，模拟服务端仅保留一笔记录', async ({ page }, info) => {
  const state = await fixture(page, false, true)
  await page.goto('/#/transactions')
  await page.getByRole('button', { name: '记一笔', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新增交易', exact: true })
  await dialog.locator('#transaction-amount').fill('12.34')
  await dialog.getByRole('button', { name: '选择餐饮分类', exact: true }).click()
  await dialog.locator('#transaction-remark').fill('原请求确认')
  await dialog.getByRole('button', { name: '保存记录', exact: true }).click()
  await expect(dialog.getByRole('status').filter({ hasText: '上次记账结果尚未确认' })).toBeVisible()
  await expect(dialog.locator('#transaction-amount')).toBeDisabled()
  expect(state.writes).toHaveLength(1)
  await page.reload()
  await page.getByRole('button', { name: '记一笔', exact: true }).click()
  await expect(dialog.locator('#transaction-amount')).toHaveValue('12.34')
  await expect(dialog.locator('#transaction-amount')).toBeDisabled()
  await dialog.getByRole('button', { name: '确认上次记账结果', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.writes).toHaveLength(2)
  expect(state.writes[1]).toEqual(state.writes[0])
  await expect(page.getByRole('button', { name: '查看交易 原请求确认', exact: true })).toHaveCount(1)
  await info.attach('original-request-retry', { contentType: 'application/json', body: JSON.stringify(state) })
  expect(state.blocked).toEqual([])
  expect(state.errors).toEqual([])
})

test('四套主题明暗切换保留编辑节点、输入、缓存和历史内容颜色', async ({ page }, info) => {
  const state = await fixture(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/#/transactions')
  await page.getByRole('button', { name: '记一笔', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新增交易', exact: true })
  const remark = dialog.locator('#transaction-remark')
  await remark.fill('切换主题仍保留的输入')
  await remark.focus()
  const handle = await remark.elementHandle()
  await page.evaluate(() => {
    const host = window as any
    const provides = (document.querySelector('#app') as any).__vue_app__._context.provides
    const values = Reflect.ownKeys(provides).map(key => provides[key])
    host.__coreThemeStore = values.find(value => value?._s instanceof Map)._s.get('theme')
    host.__coreClient = values.find(value => value?.getQueryCache)
    host.__coreQueryBefore = JSON.stringify(host.__coreClient.getQueryCache().getAll().map((q: any) => [q.queryKey, q.state.data]))
  })
  const beforeReads = state.reads.length
  for (const themeId of ['classic', 'pearl-lilac', 'mist-blue', 'smoky-rose']) for (const mode of ['light', 'dark']) {
    const result = await page.evaluate(async ({ themeId, mode }) => {
      const store = (window as any).__coreThemeStore
      return store.applyAppearance({ themeId, mode }, store.appearanceRevision)
    }, { themeId, mode })
    expect(result.status).toBe('saved')
    await expect(page.locator('html')).toHaveAttribute('data-ledger-theme', themeId)
    await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', mode)
    await expect(remark).toHaveValue('切换主题仍保留的输入')
    await expect(remark).toBeFocused()
    expect(await remark.evaluate((element, original) => element === original, handle)).toBe(true)
    expect(await page.evaluate(() => {
      const host = window as any
      return JSON.stringify(host.__coreClient.getQueryCache().getAll().map((q: any) => [q.queryKey, q.state.data])) === host.__coreQueryBefore
    })).toBe(true)
    await page.screenshot({ path: info.outputPath(`editor-${themeId}-${mode}.png`) })
  }
  expect(state.reads).toHaveLength(beforeReads)
  expect(state.writes).toEqual([])
  expect(state.blocked).toEqual([])
  expect(state.errors).toEqual([])
})
