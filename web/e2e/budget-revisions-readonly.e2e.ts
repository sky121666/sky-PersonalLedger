import { expect, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import type { Budget, BudgetRevisionRequest } from '../src/modules/budgets'
import { financeFixture } from './fixtures/financeApp'

test.use({ serviceWorkers: 'block' })

async function setup(page: Page, theme: 'light' | 'dark', supported = true) {
  const errors = await financeFixture(page, 'top')
  await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
  const declaredReads = new Set([
    '/auth/status', '/auth/profile', '/accounts', '/net-worth', '/account-logs', '/categories',
    '/tags', '/templates', '/reminders', '/debt/operations', '/transactions', '/transactions/transaction',
    '/statistics/overview', '/statistics/categories', '/statistics/trend',
    '/family/members', '/family/summary', '/family/statistics', '/budgets', '/budgets/summary',
    '/debt/capabilities', '/debt/plans', '/debt/summary', '/lendings/summary', '/inventory',
    '/ai/providers', '/ai/reports'
  ])
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace('/api/v1', '')
    const method = route.request().method()
    const origin = new URL(process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:4173').origin
    if (url.origin === origin && url.pathname.startsWith('/api/v1/')
      && ((method === 'GET' && declaredReads.has(path)) || (method === 'POST' && path === '/auth/refresh'))) {
      return route.fallback()
    }
    errors.push(`Undeclared API request: ${method} ${path}`)
    return route.abort('blockedbyclient')
  })
  const writes: BudgetRevisionRequest[] = []
  const reads: string[] = []
  const rows: Budget[] = [{
    id: 'total', category_id: null, amount: 100, alert_threshold: 75, is_active: true,
    scope_basis: 'current_settings_trial', latest_revision: 5, spent: 120.75, remaining: -20.75, percentage: 120
  }, {
    id: 'inactive-category', category_id: 'food', category_name: '餐饮', amount: null,
    alert_threshold: 80, is_active: false, scope_basis: 'inactive', latest_revision: 2,
    revision: 2, effective_month: '2026-11', spent: 30.25, remaining: null, percentage: null
  }, {
    id: 'member-total', category_id: null, member_id: 'member', member_name: '家人',
    amount: null, alert_threshold: 80, is_active: false, scope_basis: 'unknown',
    latest_revision: 3, spent: 42.5, remaining: null, percentage: null
  }]
  let lostResponse = false
  let conflict = false
  let failedRead = false
  let deferredRead: Promise<void> | undefined
  let saved: BudgetRevisionRequest | undefined
  await page.route(/\/api\/v1\/budgets(?:\/[^?]*)?(?:\?.*)?$/, async route => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace('/api/v1', '')
    if (path === '/budgets' && route.request().method() === 'GET') {
      const month = url.searchParams.get('month') || '2026-11'
      reads.push(month)
      const shouldFail = failedRead
      failedRead = false
      const gate = deferredRead
      deferredRead = undefined
      if (gate) await gate
      if (shouldFail) return route.fulfill({ status: 503, json: { code: 503, message: '合成最新版读取失败' } })
      const total = { ...rows[0]! }
      if (month < '2026-11') {
        Object.assign(total, { scope_basis: 'unknown', amount: null, remaining: null, percentage: null, is_active: false })
      } else if (saved && month >= saved.effective_month) {
        Object.assign(total, {
          scope_basis: saved.is_active ? 'recorded' : 'inactive', amount: saved.is_active ? saved.amount : null,
          alert_threshold: saved.alert_threshold,
          remaining: saved.is_active ? saved.amount - (total.spent || 0) : null,
          percentage: saved.is_active ? Math.floor((total.spent || 0) * 100 / saved.amount) : null,
          is_active: saved.is_active, revision: saved.expected_revision + 1, effective_month: saved.effective_month
        })
      }
      return route.fulfill({ json: { code: 0, data: {
        total_budget: total, category_budgets: [rows[1]], member_budgets: [rows[2]],
        ...(supported ? { metadata: {
          contract_version: 1, month, current_month: '2026-11', next_month: '2026-12',
          month_timezone: 'UTC', month_utc_offset_seconds: 0, month_timezone_basis: 'server_local',
          unknown_scope_count: month < '2026-11' ? 2 : 1
        } } : {})
      } } })
    }
    if (path === '/budgets/revisions' && route.request().method() === 'POST') {
      const payload: BudgetRevisionRequest = route.request().postDataJSON()
      writes.push(payload)
      if (conflict) return route.fulfill({ status: 409, json: { code: 40916, message: '合成版本冲突' } })
      if (lostResponse) {
        lostResponse = false
        return route.abort('failed')
      }
      saved = payload
      rows[0]!.latest_revision = payload.expected_revision + 1
      return route.fulfill({ json: { code: 0, data: {
        ...payload, id: 'synthetic-revision', budget_id: 'total', revision: payload.expected_revision + 1,
        user_id: 928, created_at: '2026-11-03T00:00:00Z'
      } } })
    }
    // The shared fixture aborts unexpected writes, including legacy APIs.
    return route.fallback()
  })
  return {
    errors, writes, reads,
    loseNextResponse: () => { lostResponse = true },
    conflictNext: () => { conflict = true },
    failNextRead: () => { failedRead = true },
    deferNextRead: () => {
      let release!: () => void
      deferredRead = new Promise<void>(resolve => { release = resolve })
      return release
    },
    publishLatestBudget: (latest: Partial<Budget>) => {
      Object.assign(rows[0]!, latest)
      conflict = false
    }
  }
}

function totalCard(page: Page) {
  return page.locator('.finance-card').filter({ has: page.locator('.budget-edit-button') })
}

for (const width of [390, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`family history distinguishes current settings trial from recorded allowance ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: theme })
    const { errors, writes } = await setup(page, theme)
    await page.route(/\/api\/v1\/budgets(?:\?.*)?$/, route => {
      const month = new URL(route.request().url()).searchParams.get('month')
      return route.fulfill({ json: { code: 0, data: {
        total_budget: null, category_budgets: [], member_budgets: [{
          id: 'member-total', member_id: 'member', member_name: '家人', category_id: null,
          amount: 300, spent: 80, remaining: 220, percentage: 27, is_active: true,
          scope_basis: month === '2026-10' ? 'current_settings_trial' : 'recorded',
        }, {
          id: 'member-food', member_id: 'member', member_name: '家人', category_id: 'food',
          category_name: '餐饮', amount: 120, spent: 30, percentage: 25, is_active: true,
          scope_basis: 'recorded',
        }],
      } } })
    })
    await page.goto('/#/family?month=2026-10')
    const panel = page.locator('section.finance-card').filter({ hasText: '家庭预算健康度' })
    await expect(panel).toContainText('含 1 项按当前设置试算；汇总不代表该月已记录额度')
    await expect(panel).toContainText('按当前设置试算 · 不是该月额度记录')
    await expect(panel).toContainText('按该月已记录额度计算')
    await expect(panel).toContainText('剩余额度 ¥220.00')
    expect(await page.locator('main').evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
    await panel.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`family-trial-${width}-${theme}.png`), fullPage: true })
    await page.reload()
    await expect(panel).toContainText('汇总不代表该月已记录额度')
    await page.getByLabel('家庭统计月份', { exact: true }).fill('2026-11')
    await expect(panel).not.toContainText('当前设置试算')
    await expect(panel.getByText('按该月已记录额度计算', { exact: true })).toHaveCount(2)
    await expect(panel).toContainText('剩余额度 ¥220.00')
    expect(writes).toEqual([])
    expect(errors).toEqual([])
  })

  test(`unknown, stopped and trial allowances retain actual consumption ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: theme })
    const { errors, writes } = await setup(page, theme)
    await page.goto('/#/budgets?month=2026-10')
    const total = totalCard(page)
    await expect(total).toContainText('额度未记录')
    await expect(total).toContainText('已用 ¥120.75')
    await expect(total).toContainText('剩余额度 —')
    await expect(total.locator('.h-1\\.5')).toHaveCount(0)
    await expect(total).not.toContainText('0%')
    const stopped = page.locator('.budget-row').filter({ hasText: '餐饮' })
    await expect(stopped.locator('.budget-state-chip')).toHaveText('已停用')
    await expect(stopped.getByRole('link', { name: '查看餐饮已用明细' })).toBeVisible()
    await expect(page.getByRole('link', { name: '查看家人总预算已用明细', exact: true })).toContainText('42.5')
    await expect(page.getByRole('link', { name: '查看餐饮已用明细', exact: true })).toHaveAttribute('href', /category_id=food/)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath(`unknown-${width}-${theme}.png`), fullPage: true })
    await page.getByLabel('预算月份', { exact: true }).fill('2026-11')
    await expect(total.locator('.budget-state-chip')).toHaveText('试算')
    await page.locator('.budget-basis summary').click()
    await expect(page.getByText('按当前设置试算 · 不是该月额度记录', { exact: true })).toBeVisible()
    await expect(total).toContainText('超支 ¥20.75')
    expect(writes).toEqual([])
    expect(errors).toEqual([])
  })

  test(`explicit next month and original CAS retry preserve history ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: theme })
    const { errors, writes, loseNextResponse } = await setup(page, theme)
    await page.goto('/#/budgets?month=2026-10')
    await page.locator('.budget-edit-button').click()
    const dialog = page.getByRole('dialog', { name: '设置总预算', exact: true })
    await expect(dialog.getByRole('combobox', { name: '生效月份', exact: true })).toHaveValue('2026-11')
    await expect(dialog.getByRole('combobox', { name: '生效月份', exact: true }).locator('option')).toHaveText(['2026-11（本月生效）', '2026-12（下月生效）'])
    await dialog.getByRole('combobox', { name: '生效月份', exact: true }).selectOption('2026-12')
    await dialog.getByRole('textbox', { name: '预算金额', exact: true }).fill('250.25')
    await dialog.getByRole('spinbutton', { name: '提醒阈值（%）', exact: true }).fill('75')
    loseNextResponse()
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '重试原请求', exact: true })).toBeVisible()
    await expect(dialog.getByRole('textbox', { name: '预算金额', exact: true })).toBeDisabled()
    await expect(dialog.getByRole('combobox', { name: '生效月份', exact: true })).toBeDisabled()
    await page.screenshot({ path: info.outputPath(`retry-${width}-${theme}.png`) })
    await dialog.getByRole('button', { name: '重试原请求', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(writes).toEqual(Array(2).fill({
      amount: 250.25, alert_threshold: 75, expected_revision: 5, effective_month: '2026-12', is_active: true
    }))
    await expect(totalCard(page)).toContainText('额度未记录')
    await page.getByLabel('预算月份', { exact: true }).fill('2026-11')
    await expect(totalCard(page).locator('.budget-state-chip')).toHaveText('试算')
    await page.getByLabel('预算月份', { exact: true }).fill('2026-12')
    await expect(page.locator('.budget-basis')).toContainText('2026-12 起生效')
    await expect(totalCard(page)).toContainText('250.25')
    await page.reload()
    await expect(page.locator('.budget-basis')).toContainText('2026-12 起生效')
    expect(errors).toEqual([])
  })

  test(`raw decimal input never silently rounds and retries the exact valid amount ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: theme })
    const { errors, writes, loseNextResponse } = await setup(page, theme)
    await page.goto('/#/budgets?month=2026-11')
    await page.locator('.budget-edit-button').click()
    const dialog = page.getByRole('dialog', { name: '设置总预算', exact: true })
    const amount = dialog.getByRole('textbox', { name: '预算金额', exact: true })
    for (const raw of ['1.001', '-0.004', '70368744177664.01', '90071992547409.91']) {
      await amount.fill(raw)
      await dialog.getByRole('button', { name: '保存', exact: true }).click()
      const warning = dialog.getByRole('alert').filter({ hasText: '请输入可精确保存的正数金额' })
      await expect(warning).toBeVisible()
      await expect(amount).toHaveValue(raw)
      await expect(amount).toBeEnabled()
      await expect(amount).toHaveAttribute('aria-invalid', 'true')
      const errorId = await warning.getAttribute('id')
      expect(errorId).toBeTruthy()
      await expect(amount).toHaveAttribute('aria-describedby', errorId!)
      await expect(amount).toBeFocused()
      expect(writes).toEqual([])
    }
    await amount.fill('.29')
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(writes).toEqual([{
      amount: 0.29, alert_threshold: 75, expected_revision: 5, effective_month: '2026-11', is_active: true
    }])

    await page.locator('.budget-edit-button').click()
    await amount.fill('1000.01')
    loseNextResponse()
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(amount).toHaveValue('1000.01')
    await expect(amount).toBeDisabled()
    await dialog.getByRole('button', { name: '重试原请求', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(writes.slice(1)).toEqual(Array(2).fill({
      amount: 1000.01, alert_threshold: 75, expected_revision: 6, effective_month: '2026-11', is_active: true
    }))
    expect(errors).toEqual([])
  })
}

test('an old backend stays readable and never receives a silently downgraded write', async ({ page }) => {
  const { writes, errors } = await setup(page, 'light', false)
  await page.goto('/#/budgets?month=2026-11')
  await page.locator('.budget-edit-button').click()
  const dialog = page.getByRole('dialog', { name: '设置总预算', exact: true })
  await expect(dialog).toContainText('当前服务尚不支持按生效月保存预算')
  await expect(dialog.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  expect(writes).toEqual([])
  expect(errors).toEqual([])
})

test('a revision conflict preserves the draft through failed reload and requires review before a new-version save', async ({ page }, info) => {
  const { writes, reads, errors, conflictNext, failNextRead, deferNextRead, publishLatestBudget } = await setup(page, 'dark')
  await page.goto('/#/budgets?month=2026-11')
  await page.locator('.budget-edit-button').click()
  const dialog = page.getByRole('dialog', { name: '设置总预算', exact: true })
  const amount = dialog.getByRole('textbox', { name: '预算金额', exact: true })
  const month = dialog.getByRole('combobox', { name: '生效月份', exact: true })
  const threshold = dialog.getByRole('spinbutton', { name: '提醒阈值（%）', exact: true })
  const save = dialog.getByRole('button', { name: '保存', exact: true })
  const review = dialog.getByRole('region', { name: '预算版本核对', exact: true })
  const resume = dialog.getByRole('button', { name: '已核对，继续编辑', exact: true })
  const originalRequest = {
    amount: 200, alert_threshold: 65, expected_revision: 5, effective_month: '2026-12', is_active: true
  }
  await amount.fill('200')
  await threshold.fill('65')
  await month.selectOption('2026-12')
  conflictNext()
  await save.click()
  await expect(review.getByRole('alert')).toHaveText('预算规则已变更。原输入保留在上方，加载最新版核对后才能继续编辑，不会自动提交。')
  await expect(review).toContainText('原输入：¥200 · 提醒 65% · 2026-12 起生效')
  async function expectLockedDraft() {
    await expect(amount).toHaveValue('200')
    await expect(threshold).toHaveValue('65')
    await expect(month).toHaveValue('2026-12')
    for (const control of [amount, threshold, month, save]) await expect(control).toBeDisabled()
    expect(writes).toEqual([originalRequest])
  }
  await expectLockedDraft()
  await expect(resume).toHaveCount(0)
  expect(reads).toEqual(['2026-11'])
  await page.screenshot({ path: info.outputPath('budget-conflict-locked.png') })

  failNextRead()
  const releaseFailedRead = deferNextRead()
  await dialog.getByRole('button', { name: '重新加载最新版', exact: true }).click()
  await expect(review).toHaveAttribute('aria-busy', 'true')
  await expect(dialog.getByRole('button', { name: '正在加载最新版…', exact: true })).toBeDisabled()
  await expectLockedDraft()
  releaseFailedRead()
  await expect(review.getByRole('alert').filter({ hasText: '合成最新版读取失败' })).toBeVisible()
  await expect(review).toHaveAttribute('aria-busy', 'false')
  await expectLockedDraft()
  await expect(resume).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '重新加载最新版', exact: true })).toBeEnabled()
  expect(reads).toEqual(['2026-11', '2026-12'])
  await page.screenshot({ path: info.outputPath('budget-conflict-reload-failed.png') })

  publishLatestBudget({
    amount: 325.75, alert_threshold: 90, latest_revision: 8, revision: 8,
    effective_month: '2026-11', scope_basis: 'recorded', is_active: true, remaining: 205, percentage: 37
  })
  const releaseLatestRead = deferNextRead()
  await dialog.getByRole('button', { name: '重新加载最新版', exact: true }).click()
  await expect(review).toHaveAttribute('aria-busy', 'true')
  await expectLockedDraft()
  releaseLatestRead()
  const latest = review.getByLabel('最新预算规则', { exact: true })
  await expect(latest).toContainText('最新规则版本 8')
  await expect(latest).toContainText('2026-12：额度 ¥325.75 · 提醒 90%')
  await expect(latest).toContainText('该月采用 2026-11 起生效的额度')
  await expect(review).toContainText('原输入：¥200 · 提醒 65% · 2026-12 起生效')
  await expect(review).toHaveAttribute('aria-busy', 'false')
  await expect(review).not.toContainText('合成最新版读取失败')
  await expectLockedDraft()
  await expect(resume).toBeEnabled()
  expect(reads).toEqual(['2026-11', '2026-12', '2026-12'])
  await page.screenshot({ path: info.outputPath('budget-conflict-latest-awaiting-review.png') })

  await resume.click()
  for (const control of [amount, threshold, month, save]) await expect(control).toBeEnabled()
  await expect(amount).toHaveValue('200')
  await expect(threshold).toHaveValue('65')
  await expect(month).toHaveValue('2026-12')
  await expect(review).toContainText('已按最新版本继续编辑')
  await expect(latest).toContainText('最新规则版本 8')
  expect(writes).toEqual([originalRequest])
  await amount.fill('201.25')
  await threshold.fill('70')
  await save.click()
  await expect(dialog).toHaveCount(0)
  expect(writes).toEqual([originalRequest, {
    amount: 201.25, alert_threshold: 70, expected_revision: 8, effective_month: '2026-12', is_active: true
  }])
  await expect(page.locator('.budget-basis')).toContainText('2026-11 起生效')
  await expect(totalCard(page)).toContainText('325.75')
  await page.getByLabel('预算月份', { exact: true }).fill('2026-12')
  await expect(page.locator('.budget-basis')).toContainText('2026-12 起生效')
  await expect(totalCard(page)).toContainText('201.25')
  await page.reload()
  await expect(totalCard(page)).toContainText('201.25')
  await page.locator('.budget-edit-button').click()
  await expect(amount).toHaveValue('201.25')
  await expect(threshold).toHaveValue('70')
  await expect(month).toHaveValue('2026-12')
  await expect(amount).toBeEnabled()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  expect(writes.map(request => request.expected_revision)).toEqual([5, 8])
  expect(errors).toEqual([])
  await page.screenshot({ path: info.outputPath('budget-conflict-saved-and-reopened.png'), fullPage: true })
  await info.attach('budget-conflict-api-evidence', {
    body: JSON.stringify({ reads, writes, errors }, null, 2), contentType: 'application/json'
  })
})
