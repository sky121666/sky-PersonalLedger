import { expect, test, type Page } from '@playwright/test'
import { installBuiltAssets } from './builtAssets'
import { failNextNavigationSave, moreNavigation, navigationDraft, openFunctions as openMore, openNavigationDisplay, showNavigationItem, storedNavigation, orderNavigation, hideNavigationItem } from './fixtures/navigationDisplay'

// Browser-only fixtures on the existing app. Every API request is intercepted:
// this suite never initializes, seeds, or writes to the server's ledger.
const navKey = 'personal-ledger:workspace:%2Fapi%2Fv1:901:navigation'
const initialPins = ['home', 'transactions', 'statistics', 'budgets', 'inventory', 'account-logs', 'more']
async function fixture(page: Page, mode = 'top', principal = 19420) {
  await installBuiltAssets(page)
  page.on('pageerror', error => { throw error })
  await page.addInitScript(({ key, pins, mode }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({version: 1, revision: 'fixture', value: { mode, pinned: pins }}))
  }, { key: navKey, pins: initialPins, mode })
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '')
    let data: unknown
    if (path === '/auth/refresh') data = { access_token: 'browser-fixture-only', expires_in: 3600 }
    else if (route.request().method() !== 'GET') {
      await route.abort()
      throw new Error(`Unexpected business mutation: ${path}`)
    }
    else if (path === '/auth/status') data = { initialized: true }
    else if (path === '/auth/profile') data = { id: 901, nickname: '', username: 'UI fixture', bio: '', avatar: '' }
    else if (path === '/debt/capabilities') data = { contract_version: 1, multiple_plans: true, explicit_allocation: true, reversal: true, managed_accounts: 'available' }
    else if (path === '/debt/plans') data = [{ id: 'plan', account_id: null, name: '演示计划', estimated_interest: null, created_at: '2026-10-01T12:00:00+08:00', original_principal: 24000, principal_balance: principal, interest_balance: 120.55, principal_paid: 4580, interest_paid: 100, status: 'active', version: 1 }]
    else if (path === '/debt/operations') data = []
    else if (path === '/accounts') data = { list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 }
    else if (['/tags', '/lendings', '/family/members', '/ai/reports', '/ai/providers'].includes(path)) data = []
    else if (path === '/budgets') data = { total_budget: null, category_budgets: [], member_budgets: [] }
    else if (path === '/budgets/summary') data = { total_amount: 0, total_spent: 0, percentage: 0, daily_available: 0, days_remaining: 0, over_budget_categories: [] }
    else if (path === '/lendings/summary') data = { total_lend_out: 0, total_borrow_in: 0, active_lend_out: 0, active_borrow_in: 0, settled_lend_out: 0, settled_borrow_in: 0, total_receivable: 0, total_payable: 0, net_lending: 0 }
    else if (path === '/debt/summary') data = { total_debt: 0, total_paid: 0, total_principal: 0, progress: 0, active_loans: 0, paid_off_loans: 0, next_payment_day: 0, next_payment_name: '', days_until_next: 0 }
    else if (path.startsWith('/family/')) data = { month: '2026-10', total_expense: 0, members: [] }
    else if (path === '/statistics/overview') data = { income: 0, expense: 0, balance: 0, income_change: 0, expense_change: 0, daily_average: 0, transaction_count: 0 }
    else if (path.startsWith('/statistics/')) data = { items: [], total: 0, total_income: 0, total_expense: 0, current_assets: 0, current_debts: 0, current_net_worth: 0 }
    else if (path === '/export/years') data = { years: [2026] }
    else if (path === '/export/report/yearly') data = null
    else if (path === '/account-logs') data = { list: [], total: 0 }
    else if (path === '/inventory') data = { items: [], categories: [] }
    else if (path.startsWith('/reminders')) data = { list: [], total: 0, total_amount: 0, total_paid: 0, total_remaining: 0 }
    else data = { list: [], total: 0 }
    await route.fulfill({ json: { code: 0, data } })
  })
}

for (const width of [320, 390, 1440]) {
  test(`reading and navigation preserve data and fit ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await fixture(page)
    await page.goto('/#/reminders')
    const overview = page.getByRole('region', { name: '分期余额概览' })
    await expect(overview).toContainText('19,420.00')
    const amounts = overview.locator('.debt-balance-total, .debt-balance-raw .font-nums')
    expect(await amounts.count()).toBeGreaterThan(0)
    for (const amount of await amounts.all()) {
      const layout = await amount.evaluate(el => {
        const range = document.createRange(); range.selectNodeContents(el)
        const rects = Array.from(range.getClientRects())
        return { lines: new Set(rects.map(r => Math.round(r.top))).size, overflow: el.scrollWidth > el.clientWidth + 1 }
      })
      expect(layout).toEqual({ lines: 1, overflow: false })
    }
    expect(await page.locator('meta[name="viewport"]').getAttribute('content')).not.toContain('user-scalable=no')
    await page.screenshot({ path: info.outputPath(`debt-${width}.png`) })
    const nav = page.getByRole('navigation', { name: '主导航' })
    await expect(nav).toBeVisible()
    const liveBefore = await nav.getByRole('button').allTextContents()
    const menu = await openMore(page)
    await expect(menu.getByRole('button', { name: /钉住|排序导航/ })).toHaveCount(0)
    const before = await storedNavigation(page, navKey)
    const liveNavButtons = page.locator('nav[aria-label="主导航"] button')
    const dialog = await openNavigationDisplay(page)
    await orderNavigation(dialog)
    await expect(dialog.getByRole('button', { name: '上移物品', exact: true })).toBeEnabled()
    await dialog.getByRole('button', { name: '上移物品', exact: true }).click()
    if (width < 768) {
      await dialog.getByRole('button', { name: '上移物品', exact: true }).click()
    }
    const selected = width < 768
      ? ['home', 'transactions', 'inventory', 'statistics', 'budgets', 'account-logs']
      : ['home', 'transactions', 'statistics', 'inventory', 'budgets', 'account-logs']
    expect(await navigationDraft(dialog)).toEqual(selected)
    expect(await storedNavigation(page, navKey)).toBe(before)
    await expect(liveNavButtons).toHaveText(liveBefore)
    await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(JSON.parse((await storedNavigation(page, navKey))!).value.pinned).toEqual([...selected, 'more'])
    await openMore(page)
    await menu.getByRole('link', { name: '账户流水', exact: true }).click()
    await expect(page).toHaveURL(/#\/account-logs$/)
    const more = page.getByRole('button', { name: /^(打开更多导航|更多导航)$/ })
    await expect(more).not.toHaveAttribute('aria-current')
    await more.click()
    await expect(menu.getByRole('link', { name: '账户流水', exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(menu.locator('[aria-current="page"]')).toHaveCount(1)
    await page.screenshot({ path: info.outputPath(`navigation-${width}.png`) })
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
    await page.reload()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('账户流水')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

// Replaces the old automatic replay on latest pins: conflicts now require
// explicitly loading the latest selection and making the intended choice again.
test('failed navigation save detects another tab and requires reselecting after loading latest', async ({ page, context }) => {
  await fixture(page)
  await page.goto('/#/account-logs')
  const before = await storedNavigation(page, navKey)
  const dialog = await openNavigationDisplay(page)
  await hideNavigationItem(dialog, '预算')
  await failNextNavigationSave(page, navKey)
  await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('尚未保存')
  expect(await storedNavigation(page, navKey)).toBe(before)
  expect(await navigationDraft(dialog)).toEqual(['home', 'transactions', 'statistics', 'inventory', 'account-logs'])

  const other = await context.newPage()
  await fixture(other)
  await other.goto('/#/account-logs')
  await other.evaluate(key => {
    const current = JSON.parse(localStorage.getItem(key)!)
    current.revision = 'another-tab'
    current.value.pinned.splice(1, 0, 'lendings')
    localStorage.setItem(key, JSON.stringify(current))
  }, navKey)
  const latest = await storedNavigation(other, navKey)
  await expect(dialog.getByRole('button', { name: '保存导航', exact: true })).toBeDisabled()
  await expect(dialog.getByRole('alert').filter({ hasText: '导航或窗口布局已变化' })).toBeVisible()
  expect(await navigationDraft(dialog)).toEqual(['home', 'transactions', 'statistics', 'inventory', 'account-logs'])
  await dialog.getByRole('button', { name: '载入最新设置', exact: true }).first().click()
  expect(await navigationDraft(dialog)).toEqual(['home', 'lendings', 'transactions', 'statistics', 'budgets', 'inventory', 'account-logs'])
  expect(await storedNavigation(page, navKey)).toBe(latest)
  await expect(dialog.getByRole('button', { name: '保存导航', exact: true })).toBeEnabled()
  await hideNavigationItem(dialog, '预算')
  await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(JSON.parse((await storedNavigation(page, navKey))!).value.pinned).toEqual(['home', 'lendings', 'transactions', 'statistics', 'inventory', 'account-logs', 'more'])
  await page.reload()
  const menu = await openMore(page)
  await expect(menu.getByRole('link', { name: '预算', exact: true })).toBeVisible()
  await expect(menu.getByRole('link', { name: '账户流水', exact: true })).toHaveAttribute('aria-current', 'page')
  await other.close()
})

for (const width of [320, 1440]) {
  test(`navigation capacity, cancel, keyboard and rail at ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await fixture(page)
    await page.goto('/#/account-logs')
    const before = await storedNavigation(page, navKey)
    const dialog = await openNavigationDisplay(page)
    await expect(dialog.getByRole('button', { name: /显示设置|不显示首页|[上下]移首页/ })).toHaveCount(0)
    await orderNavigation(dialog)
    await expect(dialog.getByRole('button', { name: '上移明细', exact: true })).toBeDisabled()
    await expect(dialog.getByRole('button', { name: '下移账户流水', exact: true })).toBeDisabled()
    await showNavigationItem(dialog, '模板')
    const replacement = dialog.getByRole('group', { name: '选择替换的导航入口' })
    await expect(replacement.getByRole('button', { name: '替换明细', exact: true })).toBeFocused()
    await expect(replacement.getByRole('button', { name: '替换首页', exact: true })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: '保存导航', exact: true })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(replacement).toHaveCount(0)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('checkbox', { name: '模板', exact: true })).toBeFocused()
    expect(await storedNavigation(page, navKey)).toBe(before)
    await showNavigationItem(dialog, '模板')
    await replacement.getByRole('button', { name: '取消替换', exact: true }).click()
    await expect(dialog).toBeVisible()
    expect(await storedNavigation(page, navKey)).toBe(before)
    await showNavigationItem(dialog, '模板')
    await replacement.getByRole('button', { name: '替换明细', exact: true }).click()
    const nav = page.getByRole('navigation', { name: '主导航' })
    const liveNavButtons = page.locator('nav[aria-label="主导航"] button')
    await expect(liveNavButtons.nth(1)).toHaveText('明细')
    await orderNavigation(dialog)
    await expect(dialog.getByRole('button', { name: '上移模板', exact: true })).toBeDisabled()
    await orderNavigation(dialog)
    await dialog.getByRole('button', { name: '下移模板', exact: true }).press('Enter')
    const selected = ['home', 'statistics', 'templates', 'budgets', 'inventory', 'account-logs']
    expect(await navigationDraft(dialog)).toEqual(selected)
    expect(await storedNavigation(page, navKey)).toBe(before)
    await page.screenshot({ path: info.outputPath(`editing-${width}.png`) })
    await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(nav.getByRole('button').nth(1)).toHaveText('统计')
    let expected = [...selected, 'more']
    if (width === 1440) {
      await page.getByRole('button', { name: '切换到侧栏导航', exact: true }).click()
      await expect(nav).toHaveAttribute('data-projection', 'rail')
      const railDialog = await openNavigationDisplay(page)
      await showNavigationItem(railDialog, '借贷')
      await expect(railDialog.getByRole('group', { name: '选择替换的导航入口' })).toHaveCount(0)
      expected = [...selected, 'lendings', 'more']
      expect(await navigationDraft(railDialog)).toEqual(expected.slice(0, -1))
      await expect(liveNavButtons.filter({ hasText: /^借贷$/ })).toHaveCount(0)
      await railDialog.getByRole('button', { name: '保存导航', exact: true }).click()
      await expect(railDialog).toHaveCount(0)
      await expect(nav.getByRole('button', { name: '账户流水', exact: true })).toHaveAttribute('aria-current', 'page')
      await expect(nav.locator('[aria-current]')).toHaveCount(1)
      await page.getByRole('button', { name: '展开侧边栏', exact: true }).click()
      await page.screenshot({ path: info.outputPath('expanded-rail.png') })
      await page.getByRole('button', { name: '切换到顶部导航', exact: true }).click()
      await expect(nav).toHaveAttribute('data-projection', 'top')
    }
    await page.reload()
    expect(JSON.parse((await storedNavigation(page, navKey))!).value).toEqual({ mode: 'top', pinned: expected })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

for (const width of [390, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`shared headings and surfaces ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    await fixture(page, theme === 'dark' ? 'rail' : 'top')
    for (const [path, title] of Object.entries({ accounts: '账户', categories: '分类管理', tags: '标签管理', templates: '快捷模板', budgets: '预算管理', lendings: '借贷', family: '家庭', reminders: '负债管理', 'account-logs': '账户流水', appearance: '外观设置', settings: '设置', statistics: '统计分析', report: '年度报告', transactions: '账单明细', ai: 'AI 分析', inventory: '物品' })) {
      await page.goto(`/#/${path}`)
      const heading = page.locator('main .finance-page-head')
      await expect(heading).toHaveCount(1)
      await expect(heading.getByRole('heading', { level: 1 })).toHaveText(title)
      const bounds = (await heading.boundingBox())!
      expect(bounds.x).toBeGreaterThanOrEqual(0)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1)
      expect(await heading.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      if (path !== 'appearance') await expect(heading.locator('.finance-back')).toHaveCount(0)
      for (const badge of await heading.locator('.finance-page-badge').all()) await expect(badge).toHaveCSS('background-image', 'none')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      if (['settings','reminders','account-logs'].includes(path)) await page.screenshot({ path: info.outputPath(`${path}-${width}-${theme}.png`) })
    }
    await page.goto('/#/')
    await expect(page.locator('.home-page')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath(`home-${width}-${theme}.png`) })
  })
}

test('long signed amount reflows at narrow width and 200 percent page zoom', async ({ page }, info) => {
  await fixture(page, 'top', -1234567.89)
  await page.setViewportSize({ width: 320, height: 900 })
  await page.goto('/#/reminders')
  const amount = page.getByRole('region', { name: '分期余额概览' }).locator('.debt-balance-total, .debt-balance-raw .font-nums').first()
  await expect(amount).toContainText('-1,234,567.89')
  expect(await amount.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const zoom = await page.addStyleTag({ content: 'html { zoom: 2; }' })
  expect(await amount.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('zoom-200.png') })
  await zoom.evaluate(el => el.parentNode?.removeChild(el))
  await page.locator('.debt-caption, .debt-balance-total, .debt-balance-raw .font-nums, .finance-title-line h1, .finance-subtitle').evaluateAll(elements => {
    const sizes = elements.map(el => parseFloat(getComputedStyle(el).fontSize) * 2)
    elements.forEach((el, index) => (el as HTMLElement).style.fontSize = `${sizes[index]}px`)
  })
  expect(await amount.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('text-200.png') })
})

for (const scheme of ['light', 'dark'] as const) {
  test(`secondary reading contrast ${scheme}`, async ({ page }, info) => {
    await fixture(page)
    await page.emulateMedia({ colorScheme: scheme })
    await page.goto('/#/reminders')
    const label = page.locator('.debt-workspace .debt-caption').first()
    await expect(label).toBeVisible()
    const sample = await label.evaluate(el => {
      const rgb = (value: string) => value.match(/[\d.]+/g)!.map(Number)
      const layers: number[][] = []
      for (let node: Element | null = el; node; node = node.parentElement) layers.unshift(rgb(getComputedStyle(node).backgroundColor))
      let bg = [255, 255, 255]
      for (const layer of layers) bg = bg.map((v, i) => (layer[i] ?? 0) * (layer[3] ?? 1) + v * (1 - (layer[3] ?? 1)))
      const color = rgb(getComputedStyle(el).color).slice(0, 3)
      const luminance = (c: number[]) => c.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum,v,i) => sum + v * [.2126,.7152,.0722][i]!,0)
      const a = luminance(color), b = luminance(bg)
      return { color, background: bg, ratio: (Math.max(a,b)+.05)/(Math.min(a,b)+.05), size: getComputedStyle(el).fontSize }
    })
    expect(sample.ratio).toBeGreaterThanOrEqual(4.5)
    expect(parseFloat(sample.size)).toBeGreaterThanOrEqual(13)
    await info.attach('contrast', { body: JSON.stringify(sample), contentType: 'application/json' })
  })
}

test('cancel a failed adjustment and leave editing using only keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await fixture(page)
  await page.goto('/#/account-logs')
  const before = await storedNavigation(page, navKey)
  const menu = await openMore(page)
  await menu.getByRole('button', { name: '常用导航', exact: true }).press('Enter')
  const dialog = page.getByRole('dialog', { name: '常用导航', exact: true })
  await orderNavigation(dialog)
  await dialog.getByRole('button', { name: '下移明细', exact: true }).press('Enter')
  await failNextNavigationSave(page, navKey)
  await dialog.getByRole('button', { name: '保存导航', exact: true }).press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('尚未保存')
  expect(await navigationDraft(dialog)).toEqual(['home', 'statistics', 'transactions', 'budgets', 'inventory', 'account-logs'])
  await dialog.getByRole('button', { name: '取消', exact: true }).press('Enter')
  await expect(dialog).toHaveCount(0)
  expect(await storedNavigation(page, navKey)).toBe(before)
  await expect(moreNavigation(page)).toBeFocused()
})
