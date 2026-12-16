import { expect, test, type Page } from '@playwright/test'
import type { Tag } from '../src/contracts/generated/model'
import { financeFixture } from './fixtures/financeApp'

// Deliberately browser-only: the existing analysis-flows suite includes CRUD.
// This suite can run on the single development instance without writing data.
async function drilldownFixture(page: Page, theme: string) {
  const errors = await financeFixture(page, 'rail', { clock: false })
  await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
  const tag = '周末 & 聚餐+#/100%'
  const category = { id: 'food', name: '餐饮', type: 'expense', icon: 'utensils', color: '#007aff', sort_order: 0 }
  const base = { type: 'expense', account_id: 'bank', account: { id: 'bank', name: '日常银行卡' }, category_id: 'food', category, member_id: 'member', transaction_date: '2026-09-15T12:00:00+08:00', source: 'manual', tags: JSON.stringify([tag]), remark: '九月餐饮' }
  const rows = [
    ...Array.from({ length: 20 }, (_, i) => ({ ...base, id: `food-${i}`, amount: 5 })),
    { ...base, id: 'unassigned-food', amount: 20, member_id: '' },
    { ...base, id: 'uncategorized', amount: 30, member_id: '', category_id: '', category: undefined, remark: '未分类采购' },
    { ...base, id: 'salary', amount: 500, type: 'income', category_id: 'salary', category: { ...category, id: 'salary', name: '工资', type: 'income' }, remark: '工资到账' },
  ]
  const budget = { id: 'total', category_id: null, amount: 300, spent: 150, remaining: 150, percentage: 50, period: 'monthly', is_active: true, alert_threshold: 80 }
  const queries: URLSearchParams[] = []
  let failing = false
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), p = url.searchParams, path = url.pathname.replace('/api/v1', '')
    if (!url.pathname.startsWith('/api/v1/')) {
      await route.abort()
      throw new Error(`Missing read fixture: ${url.pathname}`)
    }
    if (route.request().method() !== 'GET') {
      if (path === '/auth/refresh' && route.request().method() === 'POST') return route.fallback()
      await route.abort()
      throw new Error(`Unexpected mutation: ${path}`)
    }
    let data: unknown
    if (path === '/statistics/categories') data = p.get('type') === 'income'
      ? { total: 500, items: [{ category_id: 'salary', category_name: '工资', amount: 500, count: 1, percentage: 100 }] }
      : { total: 150, items: [{ category_id: 'food', category_name: '餐饮', amount: 120, count: 21, percentage: 80 }, { category_id: '', category_name: '未分类', amount: 10, count: 1, percentage: 6.67 }, { category_id: '', category_name: '未分类', amount: 20, count: 1, percentage: 13.33 }] }
    else if (path === '/budgets') data = { total_budget: budget, category_budgets: [{ ...budget, id: 'food-budget', category_id: 'food', category_name: '餐饮', spent: 120 }], member_budgets: [{ ...budget, id: 'member-budget', member_id: 'member', member_name: '家人', category_id: 'food', category_name: '餐饮', spent: 100 }] }
    else if (path === '/family/summary' || path === '/family/statistics') data = { month: p.get('month'), total_expense: 150, members: [{ member_id: 'member', name: '家人', expense_total: 100, color: '#007aff', count: 20, categories: [{ category_id: 'food', name: '餐饮', amount: 100, count: 20 }] }] }
    else if (path === '/tags') data = [
      { id: 'tag', user_id: 928, name: tag, used_count: 23, icon: 'tag', color: '#007aff', is_system: false, created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-15T04:00:00Z' },
      { id: 'empty-tag', user_id: 928, name: '未使用', used_count: 0, icon: 'tag', color: '#007aff', is_system: false, created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-15T04:00:00Z' },
    ] satisfies Tag[]
    else if (path === '/transactions') {
      queries.push(p)
      if (failing) return route.fulfill({ status: 503, json: { message: '模拟暂时不可用' } })
      const filtered = rows.filter(row => (!p.get('type') || row.type === p.get('type'))
        && (!p.get('category_id') || row.category_id === p.get('category_id'))
        && (!p.get('member_id') || row.member_id === p.get('member_id'))
        && (!p.get('uncategorized') || !row.category_id) && (!p.get('unassigned_member') || !row.member_id)
        && (!p.get('tag_name') || JSON.parse(row.tags).includes(p.get('tag_name')))
        && (!p.get('start_date') || row.transaction_date.slice(0, 10) >= p.get('start_date')!)
        && (!p.get('end_date') || row.transaction_date.slice(0, 10) <= p.get('end_date')!))
      const income = filtered.filter(row => row.type === 'income').reduce((sum, row) => sum + row.amount, 0)
      const expense = filtered.filter(row => row.type === 'expense').reduce((sum, row) => sum + row.amount, 0)
      const offset = (Number(p.get('page') || 1) - 1) * 20
      data = { list: filtered.slice(offset, offset + 20), total: filtered.length, page: offset / 20 + 1, page_size: 20, ...(p.get('with_summary') === 'true' ? { summary: { income, expense, net: income - expense } } : {}) }
    } else return route.fallback()
    await route.fulfill({ json: { code: 0, data } })
  })
  return { errors, queries, tag, fail: (value: boolean) => { failing = value } }
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}
async function total(page: Page, expense: string) {
  await expect(page.getByLabel('筛选总额')).toContainText(`支出 ${expense}`)
  await fits(page)
}

for (const width of [390, 1440]) {
  test(`环形图点选与键盘切换指向相同的分类明细 ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 930 })
    const { errors, queries } = await drilldownFixture(page, width === 390 ? 'dark' : 'light')
    await page.goto('/#/statistics?month=2026-09&type=expense')
    const panel = page.locator('.statistics-ring-details')
    await panel.locator('summary').click()
    const ring = panel.locator('.statistics-ring')
    await expect(panel.getByRole('status')).toContainText('占比最高')
    await expect(panel.getByRole('status')).toContainText('餐饮 · 80.0%')
    await expect(page.locator('.statistics-category-row[aria-current]')).toHaveCount(0)
    await panel.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`ring-summary-${width}.png`), animations: 'disabled' })
    await panel.getByRole('button', { name: '下一分类' }).click()
    await expect(panel.getByRole('status')).toContainText('未分类')
    const tones = await page.locator('.statistics-category-track i').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).backgroundColor))
    expect(new Set(tones).size).toBe(2)
    const painted = await ring.evaluate(node => getComputedStyle(node).backgroundImage)
    for (const tone of tones) expect(painted).toContain(tone)
    const box = (await ring.boundingBox())!
    await ring.click({ position: { x: box.width - 12, y: box.height / 2 } })
    await expect(panel.getByRole('status')).toContainText('餐饮 · 21 笔')
    await expect(panel).toContainText('80.0%')
    await panel.getByRole('button', { name: '下一分类' }).press('Enter')
    await expect(panel.getByRole('status')).toContainText('未分类')
    await panel.getByRole('button', { name: '上一分类' }).press('Enter')
    await panel.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`ring-${width}.png`), animations: 'disabled' })
    await panel.getByRole('link', { name: /查看餐饮支出明细/ }).click()
    await total(page, '120.00')
    expect(queries[queries.length - 1]?.get('category_id')).toBe('food')
    await page.getByRole('button', { name: '返回统计', exact: true }).click()
    await expect(page).toHaveURL(/month=2026-09/)
    expect(errors).toEqual([])
  })

  test(`单一收入分类直接查账，隐藏无效的切换按钮 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const { errors, queries } = await drilldownFixture(page, 'light')
    await page.goto('/#/statistics?month=2026-09&type=income')
    const panel = page.locator('.statistics-ring-details')
    await panel.locator('summary').click()
    await expect(panel.getByRole('status')).toContainText('工资 · 1 笔')
    await expect(panel.getByRole('button', { name: /上一分类|下一分类|总计/ })).toHaveCount(0)
    await panel.getByRole('link', { name: /查看工资收入明细/ }).click()
    await expect(page.getByLabel('筛选总额')).toContainText('收入 500.00')
    expect(queries[queries.length - 1]?.get('category_id')).toBe('salary')
    expect(errors).toEqual([])
  })

  test(`required analysis month never leaves an empty input with an active query ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await drilldownFixture(page, 'dark')
    for (const [route, label] of [['budgets', '预算月份'], ['family', '家庭统计月份']]) {
      await page.goto(`/#/${route}?month=2026-09`)
      const input = page.getByLabel(label!, { exact: true })
      await expect(input).toHaveValue('2026-09')
      await input.fill('')
      await input.blur()
      await expect(input).toHaveValue('2026-09')
      await input.fill('2026-08')
      await expect(page).toHaveURL(/month=2026-08/)
      await page.reload()
      await expect(input).toHaveValue('2026-08')
    }
  })
}

for (const width of [390, 1440]) for (const theme of ['light', 'dark']) {
  test(`analysis links preserve scope and return state ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const { errors, queries } = await drilldownFixture(page, theme)
    await page.goto('/#/statistics?month=2026-09&type=expense')
    const category = page.getByRole('link', { name: '查看餐饮支出明细', exact: true })
    await expect(category).toContainText('120.00')
    await category.focus()
    await page.keyboard.press('Enter')
    await total(page, '120.00')
    await expect(page.locator('.transaction-row')).toHaveCount(20)
    await page.getByRole('button', { name: '点击加载更多', exact: true }).click()
    await expect(page.locator('.transaction-row')).toHaveCount(21)
    await total(page, '120.00')
    await page.reload()
    await total(page, '120.00')
    expect(queries[queries.length - 1]?.get('start_date')).toBe('2026-09-01')
    expect(queries[queries.length - 1]?.get('end_date')).toBe('2026-09-30')
    expect(queries[queries.length - 1]?.get('scope')).toBe('statistics')
    await page.getByRole('button', { name: '筛选明细', exact: true }).click()
    await page.getByRole('dialog', { name: '筛选明细' }).getByRole('button', { name: '应用筛选', exact: true }).click()
    await page.getByRole('button', { name: '返回统计', exact: true }).click()
    await expect(page).toHaveURL(/statistics\?month=2026-09&type=expense$/)
    await page.getByRole('link', { name: '查看未分类支出明细', exact: true }).click()
    await total(page, '30.00')
    await page.getByRole('button', { name: '返回统计', exact: true }).click()
    await page.getByRole('group', { name: '分类类型' }).getByRole('button', { name: '收入', exact: true }).click()
    await page.getByRole('link', { name: '查看工资收入明细', exact: true }).click()
    await expect(page.getByLabel('筛选总额')).toContainText('收入 500.00')
    await page.getByRole('button', { name: '返回统计', exact: true }).click()
    await expect(page).toHaveURL(/type=income/)

    await page.goto('/#/budgets?month=2026-09')
    await expect(page.getByLabel('预算月份', { exact: true })).toHaveValue('2026-09')
    await page.getByLabel('预算月份', { exact: true }).fill('')
    await page.getByLabel('预算月份', { exact: true }).blur()
    await expect(page.getByLabel('预算月份', { exact: true })).toHaveValue('2026-09')
    await page.getByRole('link', { name: '查看总预算已用明细', exact: true }).click()
    await total(page, '150.00')
    await page.getByRole('button', { name: '返回预算', exact: true }).click()
    await expect(page.getByLabel('预算月份', { exact: true })).toHaveValue('2026-09')
    await page.getByRole('link', { name: '查看餐饮已用明细', exact: true }).click()
    await total(page, '120.00')
    await page.getByRole('button', { name: '返回预算', exact: true }).click()
    await page.getByRole('link', { name: '查看家人餐饮已用明细', exact: true }).click()
    await total(page, '100.00')
    expect(queries[queries.length - 1]?.get('member_id')).toBe('member')
    expect(queries[queries.length - 1]?.get('category_id')).toBe('food')

    await page.goto('/#/family?month=2026-09')
    await page.getByLabel('家庭统计月份', { exact: true }).fill('')
    await page.getByLabel('家庭统计月份', { exact: true }).blur()
    await expect(page.getByLabel('家庭统计月份', { exact: true })).toHaveValue('2026-09')
    await page.locator('button.family-member-button').click()
    await page.getByRole('link', { name: '查看家人餐饮明细', exact: true }).click()
    await total(page, '100.00')
    await page.getByRole('button', { name: '返回家庭', exact: true }).click()
    await expect(page.getByRole('link', { name: '查看家人全部支出明细', exact: true })).toBeVisible()
    await expect(page.getByLabel('家庭统计月份', { exact: true })).toHaveValue('2026-09')
    await page.getByRole('link', { name: '查看未归属支出明细', exact: true }).click()
    await total(page, '50.00')
    expect(queries[queries.length - 1]?.get('unassigned_member')).toBe('true')
    expect(errors).toEqual([])
  })

  test(`tag empty state and failed drilldown keep recoverable navigation ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const fixture = await drilldownFixture(page, theme)
    await page.goto('/#/tags')
    await page.getByRole('link', { name: `查看标签 ${fixture.tag} 的明细`, exact: true }).click()
    await expect(page.locator('.transaction-row')).toHaveCount(20)
    expect(fixture.queries[fixture.queries.length - 1]?.get('tag_name')).toBe(fixture.tag)
    expect(fixture.queries[fixture.queries.length - 1]?.get('scope')).toBe('ledger')
    await expect(page.getByLabel('筛选总额')).toHaveCount(0)
    await page.reload()
    await expect(page.locator('.transaction-filter-summary')).toContainText(fixture.tag)
    await page.getByRole('button', { name: '返回标签', exact: true }).click()
    await page.getByRole('link', { name: '查看标签 未使用 的明细', exact: true }).click()
    await expect(page.getByRole('heading', { name: '没有符合条件的明细', exact: true })).toBeVisible()
    await fits(page)
    await page.goto('/#/statistics?month=2026-09')
    fixture.fail(true)
    await page.getByRole('link', { name: '查看餐饮支出明细', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('交易加载失败')
    await expect(page.getByRole('button', { name: '返回统计', exact: true })).toBeVisible()
    fixture.fail(false)
    await page.getByRole('button', { name: '重新加载交易', exact: true }).click()
    await total(page, '120.00')
    expect(fixture.queries[fixture.queries.length - 1]?.get('category_id')).toBe('food')
    await page.getByRole('button', { name: '筛选明细', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '筛选明细', exact: true })
    await dialog.getByRole('button', { name: '转账', exact: true }).click()
    await dialog.getByRole('button', { name: '应用筛选', exact: true }).click()
    await expect(dialog.getByRole('alert')).toContainText('筛选条件无效')
    await dialog.getByRole('button', { name: '重置', exact: true }).click()
    await dialog.getByRole('button', { name: '应用筛选', exact: true }).click()
    await total(page, '150.00')
    expect(fixture.queries[fixture.queries.length - 1]?.get('scope')).toBe('statistics')
    await page.goBack()
    await total(page, '120.00')
    await page.getByRole('button', { name: '清除筛选', exact: true }).click()
    await total(page, '150.00')
    expect(fixture.queries[fixture.queries.length - 1]?.get('scope')).toBe('statistics')
    await expect(page.getByRole('button', { name: '清除筛选', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: '返回统计', exact: true }).click()
    await expect(page).toHaveURL(/month=2026-09/)
    await page.goto('/#/transactions?scope=statistics&type=income&start_date=2026-13-01')
    await expect(page.getByRole('alert')).toContainText('筛选条件无效')
    await page.getByRole('button', { name: '清除无效筛选', exact: true }).click()
    await expect(page.getByLabel('筛选总额')).toContainText('收入 500.00')
    expect(fixture.queries[fixture.queries.length - 1]?.get('scope')).toBe('statistics')
    expect(fixture.errors).toEqual([])
  })
}
