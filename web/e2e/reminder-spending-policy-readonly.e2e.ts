import { expect, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'

// Every request uses the existing read-only fixture. Only the exact synthetic
// payment/default endpoints below may accept writes; no live ledger is used.
test.use({ serviceWorkers: 'block' })

async function setup(page: Page, theme: 'light' | 'dark', supported = true) {
  const errors = await financeFixture(page, 'top', { clock: false })
  await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
  const reminder = {
    id: 'policy-reminder', name: '合成消费口径提醒', loan_type: 'other',
    payment_day: 15, advance_days: 3, principal: 5000, current_balance: 5000,
    amount: 1020, total_paid: 0, interest_paid: 0, is_enabled: true,
    color: '#007aff', remark: '', evidence: '', created_at: '2026-11-01',
    principal_spending_mode: '',
  }
  await page.route('**/api/v1/reminders', route => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ json: { code: 0, data: [reminder] } })
  })
  if (supported) await page.route('**/api/v1/debt/capabilities', route => route.fulfill({
    json: { code: 0, data: {
      contract_version: 1, multiple_plans: true, explicit_allocation: true,
      reversal: true, managed_accounts: 'available', operation_history: true,
      external_cash_interest: false, reminder_spending_policy_version: 1,
    } },
  }))
  return { errors, reminder }
}

async function openPayment(page: Page) {
  await page.goto('/#/reminders?view=reminders')
  await page.getByRole('button', { name: '+ 记录还款', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '记录还款', exact: true })
  await dialog.getByLabel('还款账户', { exact: true }).selectOption('bank')
  return dialog
}

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

for (const width of [390, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`new payment requires explicit principal and confirmed recorded interest ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 })
    const { errors, reminder } = await setup(page, theme)
    const payments: Record<string, unknown>[] = []
    await page.route('**/api/v1/reminders/policy-reminder/payment', async route => {
      expect(route.request().method()).toBe('POST')
      payments.push(route.request().postDataJSON())
      await route.fulfill({ json: { code: 0, data: reminder } })
    })
    const dialog = await openPayment(page)
    const confirm = dialog.getByRole('button', { name: '确认还款', exact: true })
    await dialog.getByLabel('本金', { exact: true }).fill('1000')
    await dialog.getByLabel('利息', { exact: true }).fill('20')
    await confirm.click()
    await expect(dialog.getByRole('alert')).toHaveText('请选择本金是否计入消费，不会根据关联账户推断')
    expect(payments).toHaveLength(0)
    await dialog.getByLabel('本次本金消费口径', { exact: true }).selectOption('repayment')
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await expect(dialog).toContainText('实际付款 ¥1,020.00 · 计入消费 ¥20.00')
    await dialog.getByLabel('本次利息消费口径', { exact: true }).selectOption('already_recorded')
    await confirm.click()
    await expect(dialog.getByRole('alert')).toHaveText('请确认这笔利息已计入支出')
    expect(payments).toHaveLength(0)
    await dialog.getByRole('checkbox', { name: '我确认这笔利息已计入支出', exact: true }).check()
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await expect(dialog).toContainText('计入消费 ¥0.00')
    await fits(page)
    await page.screenshot({ path: info.outputPath(`payment-policy-${width}-${theme}.png`) })
    await confirm.click()
    await expect(dialog).toHaveCount(0)
    expect(payments).toHaveLength(1)
    expect(payments[0]).toMatchObject({
      amount: 1020, principal_amount: 1000, interest_amount: 20, account_id: 'bank',
      spending_policy_version: 1, principal_spending_mode: 'repayment',
      interest_spending_mode: 'already_recorded',
    })
    expect(payments[0]?.idempotency_key).toMatch(/^[0-9a-f-]{36}$/i)
    expect(errors).toEqual([])
  })

  test(`unknown result freezes policy and key across reload and changed defaults ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 })
    const { errors, reminder } = await setup(page, theme)
    const payments: string[] = []
    await page.route('**/api/v1/reminders/policy-reminder/payment', async route => {
      payments.push(route.request().postData() || '')
      if (payments.length === 1) return route.abort('failed')
      await route.fulfill({ json: { code: 0, data: reminder } })
    })
    let dialog = await openPayment(page)
    await dialog.getByLabel('本金', { exact: true }).fill('1000')
    await dialog.getByLabel('利息', { exact: true }).fill('20')
    await dialog.getByLabel('本次本金消费口径', { exact: true }).selectOption('repayment')
    await dialog.getByRole('button', { name: '确认还款', exact: true }).click()
    await expect(dialog.getByRole('alert')).toContainText('上次还款结果尚未确认')
    await expect(dialog.getByLabel('还款总额', { exact: true })).toBeDisabled()
    reminder.principal_spending_mode = 'on_payment'
    reminder.current_balance = 0
    await page.reload()
    await page.getByRole('button', { name: '确认上次还款结果', exact: true }).click()
    dialog = page.getByRole('dialog', { name: '记录还款', exact: true })
    await expect(dialog.getByLabel('本次本金消费口径', { exact: true })).toHaveValue('repayment')
    await expect(dialog.getByLabel('本次本金消费口径', { exact: true })).toBeDisabled()
    await dialog.getByRole('button', { name: '确认上次还款结果', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(payments).toHaveLength(2)
    expect(payments[1]).toBe(payments[0])
    expect(errors).toEqual([])
  })

  for (const identified of [false, true]) test(`old backend blocks new policy and ${identified ? 'replays an identified' : 'preserves an unattributed'} legacy pending request ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 })
    // Deliberately retain financeFixture's capability response with no new field.
    const { errors, reminder } = await setup(page, theme, false)
    const payments: Record<string, unknown>[] = []
    await page.route('**/api/v1/reminders/policy-reminder/payment', async route => {
      payments.push(route.request().postDataJSON())
      await route.fulfill({ json: { code: 0, data: reminder } })
    })
    let dialog = await openPayment(page)
    await dialog.getByLabel('本次本金消费口径', { exact: true }).selectOption('repayment')
    await dialog.getByRole('button', { name: '确认还款', exact: true }).click()
    await expect(dialog.getByRole('alert')).toContainText('当前服务尚未确认支持新付款消费口径')
    expect(payments).toHaveLength(0)
    const original = await page.evaluate(identified => {
      const raw = JSON.stringify({
        version: 1, kind: 'reminder', targetId: 'policy-reminder', attempt: 1,
        key: '11111111-1111-4111-8111-111111111111',
        payload: { amount: 1020, accountId: 'bank', principal: 1000, interest: 20 },
        ...(identified ? { owner: { origin: location.origin, apiBase: '/api/v1', userId: 928 } } : {}),
      })
      sessionStorage.setItem('personal-ledger:pending-repayment:v1:reminder:policy-reminder', raw)
      return raw
    }, identified)
    await page.reload()
    await page.getByRole('button', { name: '确认上次还款结果', exact: true }).click()
    dialog = page.getByRole('dialog', { name: '记录还款', exact: true })
    await expect(dialog).toContainText('旧版未完成请求')
    await dialog.getByRole('button', { name: '确认上次还款结果', exact: true }).click()
    if (!identified) {
      await expect(dialog.getByRole('alert')).toContainText('旧还款记录缺少所属账本身份')
      await expect(dialog.getByLabel('还款总额', { exact: true })).toBeDisabled()
      await expect(dialog.getByLabel('还款总额', { exact: true })).toHaveValue('1020')
      expect(payments).toHaveLength(0)
      expect(await page.evaluate(() => sessionStorage.getItem('personal-ledger:pending-repayment:v1:reminder:policy-reminder'))).toBe(original)
      expect(errors).toEqual([])
      return
    }
    await expect(dialog).toHaveCount(0)
    expect(payments).toEqual([{
      amount: 1020, account_id: 'bank', principal_amount: 1000, interest_amount: 20,
      idempotency_key: '11111111-1111-4111-8111-111111111111',
    }])
    expect(errors).toEqual([])
  })

  test(`clears defaults by PATCH and shows ledger full amount separately from statistics ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 })
    const { errors, reminder } = await setup(page, theme)
    reminder.principal_spending_mode = 'repayment'
    const patches: Record<string, unknown>[] = []
    await page.route('**/api/v1/reminders/policy-reminder', async route => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      const body = route.request().postDataJSON()
      patches.push(body)
      Object.assign(reminder, body)
      await route.fulfill({ json: { code: 0, data: reminder } })
    })
    await page.goto('/#/reminders?view=reminders')
    await page.getByRole('button', { name: `编辑提醒 ${reminder.name}`, exact: true }).click()
    let dialog = page.getByRole('dialog', { name: '编辑提醒', exact: true })
    await dialog.getByLabel('新付款本金消费默认', { exact: true }).selectOption('')
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(patches).toHaveLength(1)
    expect(patches[0]?.principal_spending_mode).toBe('')
    const row = {
      id: 'mixed-payment', type: 'expense', amount: 1020, account_id: 'bank',
      account: { id: 'bank', name: '日常银行卡' }, source: 'reminder', reminder_id: reminder.id,
      transaction_date: '2026-11-03T12:00:00+08:00', remark: '合成混合付款',
      spending_policy_version: 1, spending_amount: 20,
      principal_spending_mode: 'repayment', interest_spending_mode: 'new_expense',
    }
    await page.route(url => url.pathname === '/api/v1/transactions', route => {
      const statistics = new URL(route.request().url()).searchParams.get('scope') === 'statistics'
      const expense = statistics ? 20 : 1020
      return route.fulfill({ json: { code: 0, data: {
        list: [row], total: 1, page: 1, page_size: 20,
        summary: { income: 0, expense, net: -expense },
      } } })
    })
    await page.goto('/#/transactions?scope=ledger')
    const item = page.locator('.transaction-row').filter({ hasText: '合成混合付款' })
    await expect(item).toContainText('计入消费 ¥20.00')
    await expect(item.locator('.transaction-amount')).toContainText('1,020.00')
    await page.goto('/#/transactions?scope=statistics&type=expense&with_summary=true')
    await expect(item).toContainText('实际付款 ¥1,020.00')
    await expect(item.locator('.transaction-amount')).toContainText('20.00')
    await expect(page.getByLabel('筛选总额')).toContainText('支出 20.00')
    await expect(page.locator('.transaction-day-sum')).toContainText('支出 20.00')
    await fits(page)
    await page.screenshot({ path: info.outputPath(`spending-drilldown-${width}-${theme}.png`) })
    await page.goto('/#/')
    const recent = page.getByRole('button', { name: '查看交易 合成混合付款', exact: true })
    await expect(recent).toContainText('计入消费 ¥20.00')
    await expect(recent).toContainText('1,020.00')
    expect(errors).toEqual([])
  })
}
