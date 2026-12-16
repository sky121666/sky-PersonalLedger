import { expect, test, type Page } from '@playwright/test'

import { installBuiltAssets } from './builtAssets'
import { failNextNavigationSave, moreNavigation, navigationDraft, observeNavigationWrites, openFunctions, openNavigationDisplay, showNavigationItem, storedNavigation, orderNavigation, hideNavigationItem } from './fixtures/navigationDisplay'

const password = 'browser-fixture-only'
const navKey = 'personal-ledger:workspace:%2Fapi%2Fv1:501:navigation'

// All pages, including secondary tabs, use synthetic browser API responses.
// No APIRequestContext calls: page.request bypasses browser route interception.
async function readonlyFixture(page: Page) {
  await installBuiltAssets(page)
  page.on('pageerror', error => { throw error })
  await page.route(url => url.pathname.startsWith('/api/'), async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '')
    const method = route.request().method()
    let data: unknown
    if (path === '/auth/refresh' || path === '/auth/login') data = { access_token: 'navigation-fixture', expires_in: 3600 }
    else if (path === '/auth/logout') data = null
    else if (method !== 'GET') {
      await route.abort()
      throw new Error(`Unexpected API mutation: ${method} ${path}`)
    }
    else if (path === '/auth/status') data = { initialized: true }
    else if (path === '/auth/profile') data = { id: 501, username: 'fixture', nickname: '', avatar: '', bio: '' }
    else if (path === '/accounts') data = { list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 }
    else if (path === '/categories') data = { list: [] }
    else if (['/tags', '/templates', '/lendings', '/family/members', '/ai/reports', '/ai/providers', '/debt/plans', '/debt/operations'].includes(path)) data = []
    else if (path === '/transactions') data = { list: [], total: 0, page: 1, page_size: 20 }
    else if (path === '/account-logs') data = { list: [], total: 0 }
    else if (path === '/debt/capabilities') data = { contract_version: 1, multiple_plans: true, explicit_allocation: true, reversal: true, managed_accounts: 'available' }
    else if (path === '/statistics/overview') data = { income: 0, expense: 0, balance: 0, income_change: 0, expense_change: 0, daily_average: 0, transaction_count: 0 }
    else if (path.startsWith('/statistics/')) data = { items: [], total: 0, total_income: 0, total_expense: 0 }
    else if (path === '/debt/summary') data = { total_debt: 0, total_paid: 0, total_principal: 0, progress: 0, active_loans: 0, paid_off_loans: 0, next_payment_day: 0, next_payment_name: '', days_until_next: 0 }
    else if (path === '/budgets') data = { total_budget: null, category_budgets: [], member_budgets: [] }
    else if (path === '/budgets/summary') data = { total_amount: 0, total_spent: 0, percentage: 0, daily_available: 0, days_remaining: 0, over_budget_categories: [] }
    else if (path === '/lendings/summary') data = { total_lend_out: 0, total_borrow_in: 0, active_lend_out: 0, active_borrow_in: 0, settled_lend_out: 0, settled_borrow_in: 0, total_receivable: 0, total_payable: 0, net_lending: 0 }
    else if (path.startsWith('/family/')) data = { month: '2026-10', total_expense: 0, members: [] }
    else if (path.startsWith('/reminders')) data = { list: [], total: 0, total_amount: 0, total_paid: 0, total_remaining: 0 }
    else {
      await route.abort()
      throw new Error(`Missing read-only API fixture: ${method} ${path}`)
    }
    await route.fulfill({ json: { code: 0, data } })
  })
}

test.beforeEach(async ({ page }) => { await readonlyFixture(page) })

async function openWorkspace(page: Page) {
  await page.goto('/#/')
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible()
}

for (const count of [1, 2, 3, 4]) {
  test(`手机底栏显示 ${count} 个常用项时记账居中，所有点击区不重叠`, async ({ page }) => {
    await page.addInitScript(({ key, count }) => {
      localStorage.setItem(key, JSON.stringify({
        version: 1, revision: 'geometry',
        value: { mode: 'top', pinned: [...['home', 'transactions', 'statistics', 'budgets'].slice(0, count), 'more'] },
      }))
    }, { key: navKey, count })
    await page.setViewportSize({ width: 320, height: 740 })
    await openWorkspace(page)
    const nav = page.getByRole('navigation', { name: '主导航' })
    await expect(nav.getByRole('button')).toHaveCount(count + 2)
    const more = nav.getByRole('button', { name: '更多导航', exact: true })
    await expect(more).toHaveText('')
    await expect(more.locator('svg.lucide-ellipsis-vertical')).toBeVisible()
    for (const width of [320, 335, 352, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 740 })
      const dock = (await nav.boundingBox())!
      expect(dock.x).toBeGreaterThanOrEqual(4)
      if (width >= 352) expect(dock.x).toBe(12)
      expect(dock.x + dock.width / 2).toBeCloseTo(width / 2, 1)
      expect(dock.y + dock.height).toBeLessThan(740)
      const add = nav.getByRole('button', { name: '记一笔' })
      const quick = (await add.boundingBox())!
      expect(quick.x + quick.width / 2).toBeCloseTo(width / 2, 1)
      expect(quick.width).toBe(quick.height)
      expect(quick.width).toBeLessThanOrEqual(48)
      await expect(add).toHaveCSS('border-radius', '50%')
      const boxes = await nav.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()))
      for (const [i, rect] of boxes.entries()) {
        expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(44)
        expect(rect.left).toBeGreaterThanOrEqual(i === 0 ? 0 : boxes[i - 1]!.right)
        expect(rect.right).toBeLessThanOrEqual(width)
      }
    }
  })
}

for (const width of [320, 390, 1440]) {
  test(`navigation shell stays coherent at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    await openWorkspace(page)
    const nav = page.getByRole('navigation', { name: '主导航' })
    await expect(nav).toBeVisible()
    for (const label of ['首页', '明细', '统计', '预算']) await expect(nav.getByRole('button', { name: label, exact: true })).toBeVisible()
    if (width < 768) {
      await expect(page.getByRole('button', { name: '更多导航', exact: true })).toBeVisible()
      await expect(page.getByRole('complementary', { name: '钉住侧栏' })).toHaveCount(0)
    } else {
      await expect(page.getByRole('button', { name: '打开更多导航', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: '切换到侧栏导航' })).toBeVisible()
    }
    await expect(nav.getByRole('button', { name: '首页', exact: true })).toHaveAttribute('aria-current', 'page')
    if (width < 768) {
      const functions = await openFunctions(page)
      await expect(functions.getByRole('link', { name: '设置', exact: true })).toBeVisible()
      await page.keyboard.press('Escape')
    } else await expect(page.getByRole('button', { name: '设置', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '记一笔', exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`navigation-${width}.png`) })
  })
}

test('top and rail modes are mutually exclusive and saved display stays consistent', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openWorkspace(page)
  const nav = page.getByRole('navigation', { name: '主导航' })
  await expect(nav).toHaveAttribute('data-projection', 'top')
  await expect(page.getByRole('complementary', { name: '钉住侧栏' })).toHaveCount(0)
  await page.getByRole('button', { name: '切换到侧栏导航', exact: true }).click()
  await expect(page.getByRole('complementary', { name: '钉住侧栏' })).toBeVisible()
  await expect(nav).toHaveAttribute('data-projection', 'rail')
  await page.screenshot({ path: testInfo.outputPath('navigation-rail.png') })
  const menu = await openFunctions(page)
  const links = await menu.getByRole('link').allTextContents()
  await expect(menu.getByRole('button', { name: /钉住|排序导航/ })).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('navigation-directory.png') })
  const liveNavButtons = page.locator('nav[aria-label="主导航"] button')
  let dialog = await openNavigationDisplay(page)
  const before = await storedNavigation(page, navKey)
  await hideNavigationItem(dialog, '预算')
  await expect(liveNavButtons.filter({ hasText: /^预算$/ })).toHaveCount(1)
  expect(await storedNavigation(page, navKey)).toBe(before)
  await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(nav.getByRole('button', { name: '预算', exact: true })).toHaveCount(0)
  await openFunctions(page)
  expect(await menu.getByRole('link').allTextContents()).toEqual(links)
  dialog = await openNavigationDisplay(page)
  await showNavigationItem(dialog, '预算')
  await expect(liveNavButtons.filter({ hasText: /^预算$/ })).toHaveCount(0)
  await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(nav.getByRole('button', { name: '预算', exact: true })).toBeVisible()
  await expect(moreNavigation(page)).toBeFocused()
  await page.reload()
  await expect(page.getByRole('complementary', { name: '钉住侧栏' })).toBeVisible()
  await expect(nav.getByRole('button', { name: '预算', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '展开侧边栏', exact: true }).click()
  await expect(page.getByRole('button', { name: '收起侧边栏', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '切换到顶部导航', exact: true }).click()
  await expect(nav).toHaveAttribute('data-projection', 'top')
})

test('switching projections preserves query, page instance and scroll; more keeps all destinations reachable', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openWorkspace(page)
  await page.goto('/#/reminders?view=reminders')
  await expect(page).toHaveURL(/\/#\/reminders\?view=reminders$/)
  const main = page.getByRole('main')
  await main.locator('.finance-page').evaluate(element => {
    element.setAttribute('data-instance-check', 'same')
    ;(element as HTMLElement).style.minHeight = '1800px'
  })
  await main.evaluate(element => { element.scrollTop = 120 })
  const previousScroll = await main.evaluate(element => element.scrollTop)
  expect(previousScroll).toBeGreaterThan(0)
  await page.getByRole('button', { name: '切换到侧栏导航', exact: true }).click()
  await expect(page).toHaveURL(/\/#\/reminders\?view=reminders$/)
  await expect(main.locator('[data-instance-check="same"]')).toHaveCount(1)
  expect(await main.evaluate(element => element.scrollTop)).toBe(previousScroll)
  await page.getByRole('button', { name: '打开更多导航', exact: true }).click()
  const menu = page.getByRole('region', { name: '更多功能' })
  await expect(menu.getByRole('link', { name: '负债', exact: true })).toHaveAttribute('aria-current', 'page')
  await menu.getByRole('link', { name: '账户', exact: true }).click()
  await expect(page).toHaveURL(/\/#\/accounts$/)
  await expect(menu).toHaveCount(0)
  await page.goto('/#/account-logs')
  await page.getByRole('button', { name: '打开更多导航', exact: true }).click()
  await expect(menu.getByRole('link', { name: '账户', exact: true })).not.toHaveAttribute('aria-current', 'page')
  await expect(menu.getByRole('link', { name: '账户流水', exact: true })).toHaveAttribute('aria-current', 'page')
})

test('keyboard disclosure and unlimited rail selections fit narrow desktop and mobile projections', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 })
  await openWorkspace(page)
  const trigger = moreNavigation(page)
  await trigger.focus()
  await trigger.press('Enter')
  const menu = page.getByRole('region', { name: '更多功能' })
  await expect(menu.getByRole('link', { name: '首页', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await page.getByRole('button', { name: '切换到侧栏导航', exact: true }).click()
  const dialog = await openNavigationDisplay(page)
  for (const label of ['账户', '负债', '借贷', '账户流水', '家庭', 'AI 分析', '报告', '分类', '标签', '模板']) {
    await showNavigationItem(dialog, label)
    await expect(dialog.getByRole('checkbox', { name: label, exact: true })).toBeVisible()
    await expect(dialog.getByRole('group', { name: '选择替换的导航入口' })).toHaveCount(0)
  }
  expect(await navigationDraft(dialog)).toHaveLength(14)
  await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: '切换到顶部导航', exact: true }).click()
  const nav = page.getByRole('navigation', { name: '主导航' })
  await expect(nav.getByRole('button')).toHaveCount(5)
  await expect(page.getByRole('button', { name: '打开更多导航', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.setViewportSize({ width: 320, height: 700 })
  await expect(nav).toHaveAttribute('data-projection', 'mobile')
  await expect(nav.getByRole('button')).toHaveCount(6)
  await expect(nav.getByRole('button', { name: '记一笔', exact: true })).toBeVisible()
  await openFunctions(page)
  await expect(menu.getByRole('link', { name: 'AI 分析', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('external navigation changes preserve an open transaction draft without finance writes', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openWorkspace(page)
  let financeWrites = 0
  page.on('request', request => {
    if (/\/api\/v1\/(transactions|accounts|debt|reminders|budgets)/.test(request.url()) && request.method() !== 'GET') financeWrites++
  })
  await page.getByRole('button', { name: '记一笔', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新增交易' })
  await dialog.getByLabel('金额', { exact: true }).fill('123.45')
  const other = await context.newPage()
  await readonlyFixture(other)
  await other.setViewportSize({ width: 1440, height: 900 })
  await other.goto('/#/')
  await other.getByRole('button', { name: '切换到侧栏导航', exact: true }).click()
  await expect(page.getByRole('complementary', { name: '钉住侧栏' })).toBeAttached()
  await expect(dialog.getByLabel('金额', { exact: true })).toHaveValue('123.45')
  expect(financeWrites).toBe(0)
  await dialog.getByRole('button', { name: '关闭交易表单' }).click()
  await expect(dialog).toHaveCount(0)
})

test('home grid responds to an expanded rail without a window resize', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 900 })
  await openWorkspace(page)
  await page.getByRole('button', { name: '切换到侧栏导航' }).click()
  await page.getByRole('button', { name: '展开侧边栏', exact: true }).click()
  const grid = page.getByRole('region', { name: '首页小组件' })
  await expect.poll(() => grid.evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)).toBe(2)
})

test('profile failure uses safe defaults and reloads only after identity is confirmed', async ({ page }) => {
  let available = false
  await page.route('**/api/v1/auth/profile', route => route.fulfill(available
    ? { json: { code: 0, data: { id: 501, username: 'fixture' } } }
    : { status: 503, json: { code: 500, message: 'fixture unavailable' } }))
  await page.setViewportSize({ width: 1440, height: 900 })
  await openWorkspace(page)
  await expect(page.getByText('导航偏好暂不可用，账本功能仍可使用。')).toBeVisible()
  await expect(page.getByRole('navigation', { name: '主导航' })).toHaveAttribute('data-projection', 'top')
  available = true
  await page.getByRole('button', { name: '重试加载偏好' }).click()
  await expect(page.getByRole('button', { name: '重试加载偏好' })).toHaveCount(0)
  await page.getByRole('button', { name: '切换到侧栏导航' }).click()
  await expect(page.getByRole('complementary', { name: '钉住侧栏' })).toBeVisible()
})

test('navigation storage failure leaves displayed and persisted selections unchanged', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openWorkspace(page)
  const before = await storedNavigation(page, navKey)
  const dialog = await openNavigationDisplay(page)
  await hideNavigationItem(dialog, '预算')
  await failNextNavigationSave(page, navKey)
  await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
  await expect(page.locator('nav[aria-label="主导航"] button').filter({ hasText: /^预算$/ })).toHaveCount(1)
  await expect(dialog.getByRole('checkbox', { name: '预算', exact: true })).not.toBeChecked()
  await expect(dialog.getByRole('alert')).toContainText('尚未保存，当前选择已保留')
  await expect(dialog.getByRole('button', { name: '保存导航', exact: true })).toBeEnabled()
  expect(await storedNavigation(page, navKey)).toBe(before)
})

test('logout and a different verified identity do not inherit the previous navigation', async ({ page }) => {
  let owner = 501
  await page.route('**/api/v1/auth/profile', route => route.fulfill({ json: { code: 0, data: { id: owner, username: `fixture-${owner}` } } }))
  await page.setViewportSize({ width: 1440, height: 900 })
  await openWorkspace(page)
  await page.getByRole('button', { name: '切换到侧栏导航' }).click()
  const display = await openNavigationDisplay(page)
  await hideNavigationItem(display, '预算')
  await display.getByRole('button', { name: '保存导航', exact: true }).click()
  await expect(display).toHaveCount(0)
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '退出登录', exact: true }).click()
  await page.getByRole('dialog', { name: '确认退出' }).getByRole('button', { name: '退出', exact: true }).click()
  await expect(page).toHaveURL(/\/#\/login$/)
  owner = 502
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '解锁', exact: true }).click()
  const nav = page.getByRole('navigation', { name: '主导航' })
  await expect(nav).toHaveAttribute('data-projection', 'top')
  await expect(nav.getByRole('button', { name: '预算', exact: true })).toBeVisible()
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.includes(':501:') && key.endsWith(':navigation')).length)).toBe(1)
})

test('Escape returns to the current more trigger after another tab changes projection', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openWorkspace(page)
  await page.getByRole('button', { name: '打开更多导航' }).click()
  const other = await context.newPage()
  await readonlyFixture(other)
  await other.setViewportSize({ width: 1440, height: 900 })
  await other.goto('/#/')
  await other.getByRole('button', { name: '切换到侧栏导航' }).click()
  await expect(page.getByRole('complementary', { name: '钉住侧栏' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('region', { name: '更多功能' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '打开更多导航' })).toBeFocused()
})

for (const version of ['invalid', 'future']) {
  test(`${version} navigation is reported and recovery preserves protected content`, async ({ page }) => {
    const key = 'personal-ledger:workspace:%2Fapi%2Fv1:501:navigation'
    const raw = version === 'invalid' ? '{broken' : '{"version":99,"revision":"future","value":{}}'
    await page.route('**/api/v1/auth/profile', route => route.fulfill({ json: { code: 0, data: { id: 501, username: 'fixture' } } }))
    await page.addInitScript(({ key, raw }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, raw) }, { key, raw })
    await page.setViewportSize({ width: 1440, height: 900 })
    await openWorkspace(page)
    await expect(page.getByRole('button', { name: '切换到侧栏导航' })).toBeDisabled()
    await expect(page.getByRole('button', { name: '重试加载偏好' })).toBeVisible()
    if (version === 'invalid') {
      await page.getByRole('button', { name: '恢复默认导航' }).click()
      await expect(page.getByRole('button', { name: '切换到侧栏导航' })).toBeEnabled()
      expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).version, key)).toBe(1)
    } else {
      await expect(page.getByText('导航偏好来自更高版本，原配置已保留，当前使用默认导航。')).toBeVisible()
      await expect(page.getByRole('button', { name: '恢复默认导航' })).toHaveCount(0)
      await page.getByRole('button', { name: '重试加载偏好' }).click()
      expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(raw)
      await page.getByRole('button', { name: '打开更多导航' }).click()
      const menu = page.getByRole('region', { name: '更多功能' })
      await expect(menu.getByRole('button', { name: '常用导航', exact: true })).toBeDisabled()
      await expect(menu.getByRole('button', { name: /钉住|排序导航/ })).toHaveCount(0)
      await menu.getByRole('link', { name: '账户', exact: true }).click()
      await expect(page).toHaveURL(/\/#\/accounts$/)
    }
  })
}

for (const width of [320, 390, 768, 1440]) {
  test(`overflow navigation preserves untouched values and saves explicit replacement and order at ${width}px`, async ({ page }, testInfo) => {
    const raw = JSON.stringify({ version: 1, revision: 'legacy', value: { mode: 'top', pinned: ['home', 'transactions', 'statistics', 'budgets', 'accounts', 'report', 'settings', 'more'] } })
    await page.addInitScript(({ key, raw }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, raw) }, { key: navKey, raw })
    await page.setViewportSize({ width, height: 900 })
    await openWorkspace(page)
    const writes = await observeNavigationWrites(page, navKey)
    const nav = page.getByRole('navigation', { name: '主导航' })
    const more = moreNavigation(page)
    if (width === 320 || width === 768) {
      await page.emulateMedia({ colorScheme: 'dark' })
      await expect(page.locator('html')).toHaveClass(/dark/)
    }
    const visibleCapacity = width < 768 ? 4 : 5
    const selected = ['home', 'transactions', 'statistics', 'budgets', 'accounts', 'report']
    const liveNavButtons = page.locator('nav[aria-label="主导航"] button')
    expect(await storedNavigation(page, navKey)).toBe(raw)
    const menu = await openFunctions(page)
    await expect(menu.getByRole('button', { name: /钉住|排序导航/ })).toHaveCount(0)
    let dialog = await openNavigationDisplay(page)
    expect(await navigationDraft(dialog)).toEqual(selected)
    await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(await storedNavigation(page, navKey)).toBe(raw)
    dialog = await openNavigationDisplay(page)
    await orderNavigation(dialog)
    await dialog.getByRole('button', { name: '下移明细', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(more).toBeFocused()
    expect(await storedNavigation(page, navKey)).toBe(raw)
    dialog = await openNavigationDisplay(page)
    await hideNavigationItem(dialog, '预算')
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(await storedNavigation(page, navKey)).toBe(raw)

    dialog = await openNavigationDisplay(page)
    await expect(dialog.getByRole('button', { name: /显示设置|不显示首页|[上下]移首页/ })).toHaveCount(0)
    await showNavigationItem(dialog, '模板')
    const replacement = dialog.getByRole('group', { name: '选择替换的导航入口' })
    await expect(replacement).toBeVisible()
    await expect(replacement.getByRole('button', { name: /^替换/ })).toHaveCount(visibleCapacity - 1)
    await expect(replacement.getByRole('button', { name: '替换首页', exact: true })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`navigation-placement-${width}.png`) })
    await replacement.getByRole('button', { name: '取消替换', exact: true }).click()
    await expect(dialog).toBeVisible()
    expect(await navigationDraft(dialog)).toEqual(selected)
    expect(await storedNavigation(page, navKey)).toBe(raw)
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await openFunctions(page)
    await menu.getByRole('link', { name: '模板', exact: true }).click()
    await expect(more).not.toHaveClass(/is-active/)
    await expect(more).not.toHaveAttribute('aria-current')
    dialog = await openNavigationDisplay(page)
    await orderNavigation(dialog)
    await dialog.getByRole('button', { name: '下移明细', exact: true }).click()
    expect(await navigationDraft(dialog)).toEqual([selected[0], selected[2], selected[1], ...selected.slice(3)])
    await expect(liveNavButtons.nth(1)).toHaveText('明细')
    await orderNavigation(dialog)
    await dialog.getByRole('button', { name: '上移明细', exact: true }).click()
    await showNavigationItem(dialog, '借贷')
    await replacement.getByRole('button', { name: '替换明细', exact: true }).click()
    await expect(dialog.getByRole('checkbox', { name: '借贷', exact: true })).toBeFocused()
    await orderNavigation(dialog)
    await expect(dialog.getByRole('button', { name: '上移借贷', exact: true })).toBeDisabled()
    expect(await storedNavigation(page, navKey)).toBe(raw)
    await expect(liveNavButtons.nth(1)).toHaveText('明细')
    expect(await writes()).toBe(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`navigation-order-${width}.png`) })
    await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(await writes()).toBe(1)
    const expected = ['home', 'lendings', ...selected.slice(2), 'more']
    expect(JSON.parse((await storedNavigation(page, navKey))!).value).toEqual({ mode: 'top', pinned: expected })
    await page.reload()
    await expect(nav.getByRole('button').nth(1)).toHaveText('借贷')
    await openFunctions(page)
    await menu.getByRole('link', { name: '设置', exact: true }).click()
    if (width < 768) {
      await expect(page).toHaveURL(/#\/settings$/)
      await expect(more).toHaveClass(/has-current-page/)
    } else await expect(page.getByRole('button', { name: '设置', exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(more).not.toHaveClass(/is-active/)
    expect(JSON.parse((await storedNavigation(page, navKey))!).value.pinned).toEqual(expected)
  })
}

test('failed reorder retains its draft and retries saving without changing the live bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openWorkspace(page)
  const dialog = await openNavigationDisplay(page)
  const nav = page.getByRole('navigation', { name: '主导航' })
  const liveNavButtons = page.locator('nav[aria-label="主导航"] button')
  const before = await liveNavButtons.allTextContents()
  const stored = await storedNavigation(page, navKey)
  await orderNavigation(dialog)
  await dialog.getByRole('button', { name: '下移明细', exact: true }).click()
  expect(await navigationDraft(dialog)).toEqual(['home', 'statistics', 'transactions', 'budgets'])
  await failNextNavigationSave(page, navKey)
  await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('尚未保存，当前选择已保留')
  expect(await storedNavigation(page, navKey)).toBe(stored)
  await expect(liveNavButtons).toHaveText(before)
  expect(await navigationDraft(dialog)).toEqual(['home', 'statistics', 'transactions', 'budgets'])
  await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(nav.getByRole('button')).toHaveText(['首页', '统计', '', '明细', '预算', ''])
  expect(JSON.parse((await storedNavigation(page, navKey))!).value.pinned).toEqual(['home', 'statistics', 'transactions', 'budgets', 'more'])
  await page.reload()
  await expect(nav.getByRole('button')).toHaveText(['首页', '统计', '', '明细', '预算', ''])
})

// A resized projection invalidates the draft just like a change from another
// tab; loading latest explicitly discards it and never writes preferences.
test('a changed window projection requires loading latest before selecting again', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const raw = JSON.stringify({ version: 1, revision: 'projection', value: { mode: 'top', pinned: ['home', 'transactions', 'statistics', 'budgets', 'accounts', 'report', 'more'] } })
  await page.addInitScript(({ key, raw }) => localStorage.setItem(key, raw), { key: navKey, raw })
  await openWorkspace(page)
  const dialog = await openNavigationDisplay(page)
  await orderNavigation(dialog)
  await dialog.getByRole('button', { name: '下移明细', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(dialog.getByRole('alert')).toContainText('导航或窗口布局已变化')
  await expect(dialog.getByRole('button', { name: '保存导航', exact: true })).toBeDisabled()
  expect(await navigationDraft(dialog)).toEqual(['home', 'statistics', 'transactions', 'budgets', 'accounts', 'report'])
  expect(await storedNavigation(page, navKey)).toBe(raw)
  await dialog.getByRole('button', { name: '载入最新设置', exact: true }).click()
  expect(await navigationDraft(dialog)).toEqual(['home', 'transactions', 'statistics', 'budgets', 'accounts', 'report'])
  expect(await storedNavigation(page, navKey)).toBe(raw)
  await orderNavigation(dialog)
  await dialog.getByRole('button', { name: '下移明细', exact: true }).click()
  await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(JSON.parse((await storedNavigation(page, navKey))!).value).toEqual({ mode: 'top', pinned: ['home', 'statistics', 'transactions', 'budgets', 'accounts', 'report', 'more'] })
})
