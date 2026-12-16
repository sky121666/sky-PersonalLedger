import { expect, test, type Page } from '@playwright/test'
import type { Budget, BudgetListResponse } from '../src/modules/budgets'
import { financeFixture } from './fixtures/financeApp'

async function budgetFixture(page: Page) {
  const errors = await financeFixture(page)
  const book: BudgetListResponse = {
    total_budget: { id: 'global-total', category_id: null, amount: 6000, period: 'monthly', alert_threshold: 80, is_active: true, spent: 1200, percentage: 20, scope_basis: 'current_settings_trial', latest_revision: 0 },
    category_budgets: [],
    member_budgets: [],
    metadata: { contract_version: 1, month: '2026-10', current_month: '2026-10', next_month: '2026-11', month_timezone: 'UTC', month_utc_offset_seconds: 0, month_timezone_basis: 'server_local', unknown_scope_count: 0 }
  }
  const writes: { path: string; payload: Record<string, unknown> }[] = []
  let failDelete = false
  await page.route(/\/api\/v1\/budgets(?:\/[^?]*)?(?:\?.*)?$/, async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '')
    if (path === '/budgets' && route.request().method() === 'GET') {
      return route.fulfill({ json: { code: 0, data: book } })
    }
    if (path === '/budgets/revisions' && route.request().method() === 'POST') {
      const payload = route.request().postDataJSON()
      if (!payload.is_active && failDelete) {
        failDelete = false
        return route.fulfill({ status: 503, json: { code: 503, message: '演示停用失败，请重试' } })
      }
      writes.push({ path, payload })
      const memberId = payload.member_id || undefined
      const categoryId = payload.category_id || null
      const budget: Budget = {
        id: `${memberId || 'global'}-${categoryId || 'total'}`, category_id: categoryId,
        category_name: categoryId === 'food' ? '餐饮' : categoryId === 'travel' ? '交通' : undefined,
        member_id: memberId, member_name: memberId ? '家人' : undefined,
        amount: payload.is_active ? payload.amount : null, period: 'monthly', alert_threshold: payload.alert_threshold,
        is_active: payload.is_active, spent: 0, percentage: payload.is_active ? 0 : null,
        remaining: payload.is_active ? payload.amount : null, scope_basis: payload.is_active ? 'recorded' : 'inactive',
        latest_revision: payload.expected_revision + 1, revision: payload.expected_revision + 1, effective_month: payload.effective_month
      }
      if (!memberId && !categoryId) book.total_budget = budget
      else {
        const list = memberId ? book.member_budgets : book.category_budgets
        const index = list.findIndex(row => row.id === budget.id)
        if (index < 0) list.push(budget)
        else list[index] = budget
      }
      return route.fulfill({ json: { code: 0, data: { ...budget, id: `revision-${budget.id}-${budget.revision}`, budget_id: budget.id, amount: payload.amount, revision: budget.latest_revision } } })
    }
    return route.fallback()
  })
  return { errors, writes, failNextDelete: () => { failDelete = true } }
}

async function changeAppearance(page: Page, scheme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: scheme })
  await expect.poll(() => page.evaluate(() => document.documentElement.style.colorScheme)).toBe(scheme)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

for (const width of [390, 1440]) {
  test(`adding an existing member budget requires review before the second write ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const { errors, writes } = await budgetFixture(page)
    await page.goto('/#/budgets')
    const add = page.getByRole('button', { name: '添加成员预算', exact: true })
    const dialog = page.getByRole('dialog', { name: '添加成员预算', exact: true })
    const amount = dialog.getByRole('textbox', { name: '预算金额', exact: true })
    const save = dialog.getByRole('button', { name: '保存', exact: true })
    await add.click()
    await amount.fill('500')
    await save.click()
    await expect(dialog).toHaveCount(0)
    await add.click()
    await amount.fill('650')
    await save.click()
    const review = dialog.getByRole('region', { name: '预算版本核对' })
    await expect(review).toBeVisible()
    await expect(save).toBeDisabled()
    expect(writes).toHaveLength(1)
    await review.getByRole('button', { name: '重新加载最新版' }).click()
    await expect(review.getByLabel('最新预算规则')).toContainText('500')
    await expect(amount).toHaveValue('650')
    await review.getByRole('button', { name: '已核对，继续编辑' }).click()
    await expect(dialog.getByRole('combobox', { name: '选择成员' })).toBeDisabled()
    await expect(dialog.getByRole('combobox', { name: '选择分类' })).toBeDisabled()
    expect(writes).toHaveLength(1)
    await save.click()
    await expect(dialog).toHaveCount(0)
    expect(writes.map(({ payload }) => [payload.member_id, payload.amount, payload.expected_revision]))
      .toEqual([['member', 500, 0], ['member', 650, 1]])
    expect(errors).toEqual([])
  })

  test(`total and category budget drafts preserve their scope after save and refresh ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: 'light' })
    const { errors, writes } = await budgetFixture(page)
    await page.goto('/#/budgets')
    const total = page.locator('.budget-edit-button')
    await total.click()
    let dialog = page.getByRole('dialog', { name: '设置总预算', exact: true })
    await expect(dialog.getByRole('textbox', { name: '预算金额', exact: true })).toHaveValue('6000')
    await dialog.getByRole('textbox', { name: '预算金额', exact: true }).fill('7000.25')
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(total).toBeEnabled()

    await page.locator('.finance-page-head').getByRole('button', { name: '添加分类预算', exact: true }).click()
    dialog = page.getByRole('dialog', { name: '添加分类预算', exact: true })
    await expect(dialog.getByRole('combobox', { name: '选择分类', exact: true })).toHaveValue('food')
    await dialog.getByRole('combobox', { name: '选择分类', exact: true }).selectOption('travel')
    const amount = dialog.getByRole('textbox', { name: '预算金额', exact: true })
    await amount.fill('350.50')
    await amount.focus()
    await changeAppearance(page, 'dark')
    await expect(amount).toHaveValue('350.50')
    await expect(amount).toBeFocused()
    await page.screenshot({ path: info.outputPath('category-dark.png') })
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('button', { name: '编辑交通预算', exact: true })).toBeVisible()
    await changeAppearance(page, 'light')
    await page.getByRole('button', { name: '编辑交通预算', exact: true }).click()
    dialog = page.getByRole('dialog', { name: '编辑分类预算', exact: true })
    await expect(dialog.getByRole('combobox', { name: '选择分类', exact: true })).toBeDisabled()
    await expect(dialog.getByRole('combobox', { name: '选择分类', exact: true })).toHaveValue('travel')
    await expect(dialog.getByRole('textbox', { name: '预算金额', exact: true })).toHaveValue('350.5')
    await dialog.getByRole('textbox', { name: '预算金额', exact: true }).fill('400.75')
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const remove = page.getByRole('button', { name: '停用交通预算', exact: true })
    await remove.click()
    dialog = page.getByRole('dialog', { name: '停用预算', exact: true })
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(remove).toBeFocused()
    await remove.click()
    await page.getByRole('dialog', { name: '停用预算', exact: true }).getByRole('button', { name: '确认停用', exact: true }).click()
    await expect(remove).toHaveCount(0)
    await expect(page.getByRole('button', { name: '编辑交通预算', exact: true })).toBeVisible()
    const stopped = page.locator('.budget-row').filter({ hasText: '交通' })
    await expect(stopped.locator('.budget-state-chip')).toHaveText('已停用')
    await expect(stopped.getByRole('link', { name: '查看交通已用明细' })).toBeVisible()
    expect(writes).toEqual([
      { path: '/budgets/revisions', payload: { amount: 7000.25, alert_threshold: 80, expected_revision: 0, effective_month: '2026-10', is_active: true } },
      { path: '/budgets/revisions', payload: { category_id: 'travel', amount: 350.5, alert_threshold: 80, expected_revision: 0, effective_month: '2026-10', is_active: true } },
      { path: '/budgets/revisions', payload: { category_id: 'travel', amount: 400.75, alert_threshold: 80, expected_revision: 1, effective_month: '2026-10', is_active: true } },
      { path: '/budgets/revisions', payload: { category_id: 'travel', amount: 0, alert_threshold: 80, expected_revision: 2, effective_month: '2026-10', is_active: false } }
    ])
    await page.screenshot({ path: info.outputPath('budget-light.png'), fullPage: true })
    expect(errors).toEqual([])
  })

  test(`member total and category budgets retain ownership, retry and focus ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: 'dark' })
    const { errors, writes, failNextDelete } = await budgetFixture(page)
    await page.goto('/#/budgets')
    await page.getByRole('button', { name: '添加成员预算', exact: true }).click()
    let dialog = page.getByRole('dialog', { name: '添加成员预算', exact: true })
    await expect(dialog.getByRole('combobox', { name: '选择成员', exact: true })).toHaveValue('member')
    await expect(dialog.getByRole('combobox', { name: '选择分类', exact: true })).toHaveValue('')
    await dialog.getByRole('textbox', { name: '预算金额', exact: true }).fill('2500.50')
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await page.getByRole('button', { name: '添加成员预算', exact: true }).click()
    dialog = page.getByRole('dialog', { name: '添加成员预算', exact: true })
    await dialog.getByRole('combobox', { name: '选择分类', exact: true }).selectOption('food')
    await dialog.getByRole('textbox', { name: '预算金额', exact: true }).fill('800.25')
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await page.reload()
    await page.getByRole('button', { name: '编辑家人的餐饮', exact: true }).click()
    dialog = page.getByRole('dialog', { name: '编辑成员预算', exact: true })
    await expect(dialog.getByRole('combobox', { name: '选择成员', exact: true })).toBeDisabled()
    await expect(dialog.getByRole('combobox', { name: '选择分类', exact: true })).toBeDisabled()
    await expect(dialog.getByRole('textbox', { name: '预算金额', exact: true })).toHaveValue('800.25')
    await changeAppearance(page, 'light')
    await page.screenshot({ path: info.outputPath('member-light.png') })
    await page.keyboard.press('Escape')
    const remove = page.getByRole('button', { name: '停用家人的餐饮', exact: true })
    await remove.click()
    dialog = page.getByRole('dialog', { name: '停用预算', exact: true })
    failNextDelete()
    await dialog.getByRole('button', { name: '确认停用', exact: true }).click()
    await expect(page.getByText('演示停用失败，请重试', { exact: true })).toBeVisible()
    await expect(dialog).toHaveAttribute('aria-busy', 'false')
    await expect(page.getByRole('button', { name: '停用家人的餐饮', exact: true, includeHidden: true })).toHaveCount(1)
    await changeAppearance(page, 'dark')
    await dialog.getByRole('button', { name: '重试原请求', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(remove).toHaveCount(0)
    await expect(page.getByRole('button', { name: '编辑家人的总预算', exact: true })).toBeVisible()
    expect(writes).toEqual([
      { path: '/budgets/revisions', payload: { amount: 2500.5, alert_threshold: 80, member_id: 'member', expected_revision: 0, effective_month: '2026-10', is_active: true } },
      { path: '/budgets/revisions', payload: { category_id: 'food', amount: 800.25, alert_threshold: 80, member_id: 'member', expected_revision: 0, effective_month: '2026-10', is_active: true } },
      { path: '/budgets/revisions', payload: { category_id: 'food', amount: 0, alert_threshold: 80, member_id: 'member', expected_revision: 1, effective_month: '2026-10', is_active: false } }
    ])
    await page.screenshot({ path: info.outputPath('member-dark.png'), fullPage: true })
    expect(errors).toEqual([])
  })
}
