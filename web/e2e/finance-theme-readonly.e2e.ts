import { changeWorkspaceScheme } from './fixtures/navigationDisplay'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { financeFixture as fixture } from './fixtures/financeApp'

const budgetMetadata = {
  contract_version: 1, month: '2026-10', current_month: '2026-10', next_month: '2026-11',
  month_timezone: 'Asia/Shanghai', month_utc_offset_seconds: 28800, month_timezone_basis: 'server_local',
  unknown_scope_count: 0,
}

// Keyboard inspection needs a dense calendar. The single-day fixture uses the compact list.
async function withDailyBars(page: Page) {
  await page.route('**/api/v1/statistics/trend*', route => {
    const month = new URL(route.request().url()).searchParams.get('month')
    const items = [
      { date: month + '-10', income: 8000, expense: 1000, balance: 7000 },
      { date: month + '-12', income: 0, expense: 100, balance: -100 },
      { date: month + '-14', income: 0, expense: 100, balance: -100 },
    ]
    return route.fulfill({ json: { code: 0, data: { total_income: 8000, total_expense: 1200, items } } })
  })
}

async function settled(page: Page) {
  await expect(page.locator('.ledger-workspace')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('html')).not.toHaveClass(/theme-switching/)
  await expect(page.locator('.finance-dialog-enter-active')).toHaveCount(0)
  await expect.poll(() => page.locator('[role="dialog"]').evaluateAll(elements =>
    elements.flatMap(element => element.getAnimations({ subtree: true }))
      .filter(animation => animation.playState === 'running' && animation.playbackRate !== 0
        && Number.isFinite(animation.effect?.getComputedTiming().endTime))
      .map(animation => ({
        state: animation.playState,
        time: animation.currentTime,
        end: animation.effect?.getComputedTiming().endTime,
      })),
  )).toEqual([])
}

async function fits(page: Page, target: Locator) {
  const box = (await target.boundingBox())!
  expect(box).not.toBeNull()
  expect(box.x).toBeGreaterThanOrEqual(-1)
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1)
  expect(await target.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

async function dialogUsable(page: Page, dialog: Locator) {
  await expect(dialog).toBeVisible()
  await settled(page)
  await fits(page, dialog)
  const controls = dialog.locator('button:enabled,input:enabled,select:enabled,textarea:enabled,summary').filter({ visible: true })
  const first = controls.first(), last = controls.last()
  await first.focus()
  await page.keyboard.press('Shift+Tab')
  await expect(last).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(first).toBeFocused()
  const footer = dialog.locator('footer')
  if (await footer.count()) {
    const box = (await footer.boundingBox())!
    expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1)
    for (const button of await footer.getByRole('button').all()) {
      expect(await button.evaluate(el => {
        const r = el.getBoundingClientRect()
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        return hit === el || el.contains(hit)
      })).toBe(true)
    }
  }
}

const pages = [
  { path: 'transactions?keyword=家庭采购', title: '账单明细', ready: '.transaction-row' },
  { path: 'statistics', title: '统计分析', ready: '[data-drilldown-day]' },
  { path: 'budgets', title: '预算管理', ready: '.budget-edit-button' },
  { path: 'reminders?account_id=card', title: '负债管理', ready: '.debt-plan-card' },
  { path: 'family', title: '家庭', ready: '.family-member-button' },
  { path: 'ai', title: 'AI 分析', ready: '[data-testid="ai-report-document"]' },
]

for (const width of [320, 390, 1440]) {
  for (const item of pages) {
    test(`${item.title} refresh and manual appearance preserve layout ${width}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme: 'light' })
      const errors = await fixture(page, width === 320 ? 'top' : 'rail')
      await page.goto(`/#/${item.path}`)
      await expect(page.getByRole('heading', { name: item.title, exact: true, level: 1 })).toBeVisible()
      await expect(page.locator(item.ready).first()).toBeVisible()
      await settled(page)
      const frame = page.locator('.finance-frame').first()
      const initial = (await frame.boundingBox())!
      for (const scheme of ['dark', 'light', 'dark'] as const) {
        await changeWorkspaceScheme(page, scheme)
        await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', scheme)
        await settled(page)
        expect(await page.locator('html').evaluate(el => getComputedStyle(el).colorScheme)).toBe(scheme)
        const box = (await frame.boundingBox())!
        for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(box[key] - initial[key])).toBeLessThanOrEqual(1)
        await fits(page, frame)
        if (scheme === 'light' || scheme === 'dark') await page.screenshot({ path: info.outputPath(`${scheme}.png`), fullPage: true })
      }
      await page.reload()
      await expect(page.locator(item.ready).first()).toBeVisible()
      await settled(page)
      await expect(page.locator('html')).toHaveClass(/dark/)
      expect(decodeURIComponent(new URL(page.url()).hash)).toBe(`#/${item.path}`)
      const box = (await frame.boundingBox())!
      for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(box[key] - initial[key])).toBeLessThanOrEqual(1)
      expect(errors).toEqual([])
    })
  }
}

const forms = [
  { path: 'transactions', trigger: '筛选明细', title: '筛选明细', field: '开始日期', draft: '2026-10-01' },
  { path: 'transactions', trigger: '查看交易 家庭采购', title: '编辑交易', field: '备注', draft: '未保存的交易备注' },
  { path: 'budgets', trigger: '修改', title: '设置总预算', field: '预算金额', draft: '6500' },
  { path: 'budgets', trigger: '添加分类预算', title: '添加分类预算', field: '预算金额', draft: '1234' },
  { path: 'budgets', trigger: '添加成员预算', title: '添加成员预算', field: '预算金额', draft: '1800' },
  { path: 'reminders?account_id=card', trigger: '新建计划', title: '新建分期计划', field: '计划名称', draft: '保留的计划草稿' },
  { path: 'reminders?account_id=card', trigger: '登记付款', title: '登记付款', field: '本次付款金额', draft: '600' },
  { path: 'reminders?view=reminders', trigger: '添加提醒', title: '添加提醒', field: '提醒名称', draft: '保留的提醒草稿' },
  { path: 'family', trigger: '管理成员', title: '新增成员', field: '成员名称', draft: '保留的成员草稿' },
  { path: 'ai', trigger: '新建分析', title: '新建分析', field: '开始日期', draft: '2026-10-03' },
]

for (const width of [390, 1440]) {
  for (const item of forms) {
    test(`${item.title} system appearance retains draft focus and modal actions ${width}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 844 })
      await page.emulateMedia({ colorScheme: 'light' })
      const errors = await fixture(page)
      await page.goto(`/#/${item.path}`)
      const trigger = page.getByRole('button', { name: item.trigger, exact: true }).first()
      await trigger.click()
      if (item.path === 'family') await page.getByRole('dialog').getByRole('button', { name: '新增成员', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: item.title, exact: true })
      if (item.path === 'ai') await dialog.getByRole('combobox', { name: '时间范围', exact: true }).selectOption('custom')
      await dialogUsable(page, dialog)
      const field = item.path === 'budgets'
        ? dialog.getByRole('textbox', { name: item.field, exact: true })
        : dialog.getByLabel(item.field, { exact: true })
      await field.fill(item.draft)
      await field.focus()
      await settled(page)
      const initial = (await dialog.boundingBox())!
      for (const scheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme: scheme })
        await expect.poll(() => field.evaluate(el => getComputedStyle(el).colorScheme)).toBe(scheme)
        await expect(field).toHaveValue(item.draft)
        await expect(field).toBeFocused()
        await settled(page)
        const box = (await dialog.boundingBox())!
        for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(box[key] - initial[key])).toBeLessThanOrEqual(1)
        await fits(page, dialog)
        await page.screenshot({ path: info.outputPath(`${scheme}-draft.png`) })
      }
      if (width === 390) {
        await page.setViewportSize({ width, height: 420 })
        await dialogUsable(page, dialog)
        await expect(field).toHaveValue(item.draft)
        await page.setViewportSize({ width, height: 844 })
      }
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      if (item.title === '编辑交易') {
        const confirmation = page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true })
        await expect(confirmation).toBeVisible()
        await confirmation.getByRole('button', { name: '放弃修改', exact: true }).click()
        await expect(confirmation).toHaveCount(0)
      }
      await expect(trigger).toBeFocused()
      expect(errors).toEqual([])
    })
  }
}

for (const width of [390, 1440]) {
  test(`nested filters and confirmation cancellation restore focus ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: 'dark' })
    const errors = await fixture(page)
    await page.goto('/#/transactions')
    const filter = page.getByRole('button', { name: '筛选明细', exact: true })
    await filter.click()
    const dialog = page.getByRole('dialog', { name: '筛选明细', exact: true })
    const account = dialog.getByRole('button', { name: '账户', exact: true })
    await account.click()
    const search = dialog.getByRole('combobox', { name: '搜索账户', exact: true })
    await search.fill('银行卡')
    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(() => search.evaluate(el => getComputedStyle(el).colorScheme)).toBe('light')
    await expect(search).toHaveValue('银行卡')
    await expect(dialog.getByRole('option', { name: /日常银行卡/ })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    await expect(account).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(filter).toBeFocused()
    const transactionMenu = page.getByRole('button', { name: '交易操作 家庭采购', exact: true })
    await transactionMenu.click()
    await page.getByRole('menuitem', { name: '删除…', exact: true }).click()
    const confirmation = page.getByRole('dialog', { name: '确认删除', exact: true })
    await dialogUsable(page, confirmation)
    await confirmation.getByRole('button', { name: '取消', exact: true }).click()
    await expect(transactionMenu).toBeFocused()
    await expect(page.locator('.transaction-row')).toHaveCount(1)
    await page.goto('/#/family')
    const manage = page.getByRole('button', { name: '管理成员', exact: true, includeHidden: true })
    await manage.click()
    const manager = page.getByRole('dialog', { name: '管理成员', exact: true })
    const disable = manager.getByRole('button', { name: '停用成员 家人', exact: true })
    await disable.click()
    const child = page.getByRole('dialog', { name: '停用成员', exact: true })
    await dialogUsable(page, child)
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(() => child.evaluate(el => getComputedStyle(el).colorScheme)).toBe('dark')
    await page.screenshot({ path: info.outputPath('nested-dark.png') })
    await page.keyboard.press('Escape')
    await expect(child).toHaveCount(0)
    await expect(disable).toBeFocused()
    await expect(page.locator('#app')).toHaveAttribute('aria-hidden', 'true')
    await expect.poll(async () => {
      await disable.focus()
      await manage.focus()
      return manager.evaluate(element => element.contains(document.activeElement))
    }).toBe(true)
    await page.keyboard.press('Escape')
    await expect(manager).toHaveCount(0)
    await expect(manage).toBeFocused()
    await expect(page.locator('#app')).not.toHaveAttribute('aria-hidden')
    expect(errors).toEqual([])
  })

  test(`budget failed save keeps draft and restores controls across theme change ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: 'light' })
    const errors = await fixture(page)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    await page.route('**/api/v1/budgets/revisions', async route => {
      expect(route.request().method()).toBe('POST')
      await gate
      await route.fulfill({ status: 422, json: { code: 422, message: '演示校验失败，未保存' } })
    })
    await page.goto('/#/budgets')
    const trigger = page.locator('.finance-head-actions').getByRole('button', { name: '添加分类预算', exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: '添加分类预算', exact: true })
    const amount = dialog.getByRole('textbox', { name: '预算金额', exact: true })
    await amount.fill('1234')
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    try {
      await expect(dialog).toHaveAttribute('aria-busy', 'true')
      await page.emulateMedia({ colorScheme: 'dark' })
      await expect.poll(() => amount.evaluate(el => getComputedStyle(el).colorScheme)).toBe('dark')
      await page.keyboard.press('Escape')
      await expect(dialog).toBeVisible()
      await expect(amount).toBeDisabled()
    } finally { release() }
    await expect(dialog).toHaveAttribute('aria-busy', 'false')
    await expect(amount).toHaveValue('1234')
    await expect(amount).toBeEnabled()
    await expect(dialog.getByRole('button', { name: '保存', exact: true })).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    expect(errors).toEqual([])
  })

  test(`AI history and cancellation retain the visible report ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: 'dark' })
    const errors = await fixture(page)
    await page.goto('/#/ai')
    const history = page.getByRole('button', { name: '历史报告', exact: true })
    await history.click()
    const dialog = page.getByRole('dialog', { name: '历史报告', exact: true })
    await dialogUsable(page, dialog)
    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(() => dialog.evaluate(el => getComputedStyle(el).colorScheme)).toBe('light')
    await page.keyboard.press('Escape')
    await expect(history).toBeFocused()
    const actions = page.getByRole('button', { name: '报告操作', exact: true })
    await actions.click()
    await page.getByRole('menuitem', { name: '以此周期新建', exact: true }).click()
    const generation = page.getByRole('dialog', { name: '新建分析', exact: true })
    await dialogUsable(page, generation)
    await generation.getByRole('button', { name: '取消', exact: true }).click()
    await expect(generation).toHaveCount(0)
    await expect(actions).toBeFocused()
    await actions.click()
    await page.getByRole('menuitem', { name: '删除此报告', exact: true }).click()
    const confirmation = page.getByRole('dialog', { name: '删除报告', exact: true })
    await dialogUsable(page, confirmation)
    await page.screenshot({ path: info.outputPath('cancel-report.png') })
    await confirmation.getByRole('button', { name: '取消', exact: true }).click()
    await expect(confirmation).toHaveCount(0)
    await expect(actions).toBeFocused()
    await expect(page.getByRole('heading', { name: '十月收支回顾', exact: true })).toBeVisible()
    expect(errors).toEqual([])
  })

  test(`statistics keyboard tooltip and theme refresh ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: 'light' })
    const errors = await fixture(page)
    await withDailyBars(page)
    await page.goto('/#/statistics')
    await page.getByRole('button', { name: '同看', exact: true }).click()
    const day = page.locator('[data-trend-day="2026-10-10"]')
    await day.focus()
    await expect(page.getByRole('tooltip')).toContainText('8,000.00')
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await expect.poll(() => page.locator('html').evaluate(el => getComputedStyle(el).colorScheme)).toBe(scheme)
      await expect(day).toBeFocused()
      await fits(page, page.getByRole('tooltip'))
      await page.screenshot({ path: info.outputPath(`tooltip-${scheme}.png`) })
    }
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('[data-trend-day="2026-10-11"]')).toBeFocused()
    await expect(page.getByRole('tooltip')).toContainText('0.00')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('tooltip')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test(`statistics inspection is cleared before a delayed month replaces its chart ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const errors = await fixture(page)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    await withDailyBars(page)
    await page.route('**/api/v1/statistics/trend*', async route => {
      if (new URL(route.request().url()).searchParams.get('month') === '2026-09') await gate
      await route.fallback()
    })
    await page.goto('/#/statistics')
    await page.getByRole('button', { name: '同看', exact: true }).click()
    await page.locator('[data-trend-day="2026-10-10"]').focus()
    await expect(page.getByRole('tooltip')).toContainText('8,000.00')
    try {
      await page.getByRole('button', { name: '上个月', exact: true }).click()
      await expect(page.getByRole('tooltip')).toHaveCount(0)
      await expect(page.locator('[data-trend-day]')).toHaveCount(0)
      await expect(page.locator('.finance-page-head')).toContainText('2026年9月')
    } finally { release() }
    await expect(page.locator('[data-trend-day]')).toHaveCount(30)
    await page.locator('[data-trend-day="2026-09-10"]').focus()
    await expect(page.getByRole('tooltip')).toContainText('9月10日')
    await page.keyboard.press('End')
    await expect(page.locator('[data-trend-day="2026-09-30"]')).toBeFocused()
    await expect(page.getByRole('tooltip')).toContainText('0.00')
    expect(errors).toEqual([])
  })
}

for (const width of [390, 1440]) {
  test(`budget refresh does not offer empty settings before data or after failure ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const errors = await fixture(page)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let fail = true
    await page.route(url => url.pathname === '/api/v1/budgets', async route => {
      await gate
      if (fail) await route.fulfill({ status: 503, json: { code: 503, message: '演示加载失败' } })
      else await route.fallback()
    })
    await page.goto('/#/budgets')
    const total = page.locator('.budget-edit-button')
    try {
      await expect(page.getByRole('heading', { name: '预算管理', exact: true })).toBeVisible()
      await expect(total).toBeDisabled()
      await expect(page.getByText('暂未设置月度总预算', { exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: '添加分类预算', exact: true })).toBeDisabled()
    } finally { release() }
    await expect(page.getByRole('button', { name: '重新加载预算', exact: true })).toBeVisible()
    await expect(total).toBeDisabled()
    await expect(page.getByText('暂未设置月度总预算', { exact: true })).toHaveCount(0)
    fail = false
    await page.getByRole('button', { name: '重新加载预算', exact: true }).click()
    await expect(total).toBeEnabled()
    await total.click()
    await expect(page.getByRole('dialog', { name: '设置总预算' }).getByRole('textbox', { name: '预算金额', exact: true })).toHaveValue('6000')
    await page.keyboard.press('Escape')
    await expect(total).toBeFocused()
    expect(errors).toEqual([])
  })

  test(`budget simulated save stays busy through refresh and restores a focus destination ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const errors = await fixture(page)
    const budgets = ['food', 'travel'].map((id, index) => ({
      id: `${id}-budget`, category_id: id, category_name: index ? '交通' : '餐饮',
      amount: 2000, period: 'monthly', alert_threshold: 80, is_active: true, spent: 100, remaining: 1900, percentage: 5,
      scope_basis: 'recorded', latest_revision: 0,
    }))
    let saved = false, writes = 0, release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    await page.route(url => url.pathname === '/api/v1/budgets', async route => {
      if (saved) await gate
      await route.fulfill({ json: { code: 0, data: { total_budget: null, category_budgets: budgets, member_budgets: [], metadata: budgetMetadata } } })
    })
    await page.route('**/api/v1/budgets/revisions', async route => {
      expect(route.request().method()).toBe('POST')
      expect(route.request().postDataJSON()).toMatchObject({ category_id: 'food', amount: 2100 })
      writes++
      saved = true
      budgets[0]!.amount = 2100
      budgets[0]!.latest_revision = 1
      await route.fulfill({ json: { code: 0, data: { ...budgets[0], revision: 1, effective_month: '2026-10' } } })
    })
    await page.goto('/#/budgets')
    await page.getByRole('button', { name: '编辑餐饮预算', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '编辑分类预算', exact: true })
    await dialog.getByRole('textbox', { name: '预算金额', exact: true }).fill('2100')
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    const content = page.getByRole('region', { name: '预算内容', exact: true, includeHidden: true })
    try {
      await expect(dialog).toHaveAttribute('aria-busy', 'true')
      await expect(dialog.getByRole('textbox', { name: '预算金额', exact: true })).toBeDisabled()
      await expect(dialog.getByRole('button', { name: '保存中…', exact: true })).toBeDisabled()
      await expect(page.getByRole('button', { name: '添加分类预算', exact: true, includeHidden: true })).toBeDisabled()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeVisible()
      await dialog.locator('#budget-form').dispatchEvent('submit')
      expect(writes).toBe(1)
    } finally { release() }
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: '编辑餐饮预算', exact: true })).toBeVisible()
    await expect(content).toBeFocused()
    expect(writes).toBe(1)
    expect(errors).toEqual([])
  })

  test(`transaction filter selection marker matches its button after entrance and theme change ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' })
    const errors = await fixture(page)
    await page.goto('/#/transactions?type=transfer')
    await page.getByRole('button', { name: '筛选明细', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '筛选明细', exact: true })
    await settled(page)
    const group = dialog.getByRole('group', { name: '交易类型', exact: true })
    async function aligned() {
      const button = (await group.locator('[aria-pressed="true"]').boundingBox())!
      const marker = (await group.locator('.finance-selection-marker').boundingBox())!
      for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(button[key] - marker[key])).toBeLessThanOrEqual(1)
    }
    await aligned()
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(() => dialog.evaluate(el => getComputedStyle(el).colorScheme)).toBe('dark')
    await aligned()
    await group.getByRole('button', { name: '收入', exact: true }).click()
    await settled(page)
    await aligned()
    await page.screenshot({ path: info.outputPath('filter-marker.png') })
    await page.keyboard.press('Escape')
    expect(errors).toEqual([])
  })
}
