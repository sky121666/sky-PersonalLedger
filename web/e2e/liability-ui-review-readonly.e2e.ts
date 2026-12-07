import { writeFile } from 'node:fs/promises'
import { expect, test, type Locator, type Page, type Route } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

const origin = new URL(process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550').origin
const bank = {
  id: 'bank', name: '日常银行卡', type: 'bank_card', icon: '', color: '#007aff',
  current_balance: 8800, initial_balance: 8800, total_paid: 0, sort_order: 0,
  is_archived: false, debt_tracking_mode: 'legacy',
}
const card = {
  ...bank, id: 'card', name: '有欠款信用卡', type: 'credit', current_balance: 1200,
  initial_balance: 1200, credit_limit: 50000, payment_day: 18, billing_day: 8, interest_rate: 18,
}
const zeroCard = {
  ...card, id: 'card-zero', name: '零欠款信用卡', current_balance: 0,
  initial_balance: 0, payment_day: 25, billing_day: 15, interest_rate: 0,
}
const reminder = {
  id: 'reminder-card', name: '信用卡甲还款提醒', account_id: card.id,
  loan_type: 'credit_card', payment_day: 18, billing_day: 8, advance_days: 3,
  amount: 100, principal: 50000, current_balance: 1200, total_paid: 0, interest_paid: 0,
  color: '#007aff', remark: '', evidence: '', is_enabled: true, created_at: '2026-10-01T04:00:00Z',
}
const lending = {
  id: 'lending-review', user_id: 928, type: 'lend_out', contact_name: '逐笔还款核对对象',
  principal: 1000, current_balance: 800, total_repaid: 200,
  lend_date: '2026-11-01T10:00:00+08:00', due_date: '2026-11-06T00:30:00+08:00',
  is_settled: false, remark: '', evidence: '', created_at: '2026-11-01T02:00:00Z', updated_at: '2026-11-04T02:00:00Z',
}
const plan = {
  id: 'plan', account_id: 'card', name: '家电分期', original_principal: 2400, opening_principal: 2400,
  principal_balance: 2000, interest_balance: 60, estimated_interest: null, principal_paid: 400,
  interest_paid: 20, status: 'active', version: 1, created_at: '2026-10-01T12:00:00+08:00',
}
type CapturedWrite = { method: string; path: string; raw: string | null; payload: Record<string, unknown> }
const audits = new WeakMap<Page, {
  unexpected: string[]; errors: string[]; writes: CapturedWrite[]; journalSnapshots: Record<string, unknown[]>
}>()

test.use({ serviceWorkers: 'block' })
test.afterEach(async ({ page }, info) => {
  const audit = audits.get(page)
  if (!audit) return
  const path = info.outputPath('request-audit.json')
  await writeFile(path, JSON.stringify(audit, null, 2))
  await info.attach('intercepted-liability-requests', {
    path, contentType: 'application/json',
  })
  expect(audit.unexpected, 'undeclared API requests and writes must abort').toEqual([])
  expect(audit.errors, 'browser runtime errors').toEqual([])
})

async function auditFixture(page: Page, width: number) {
  const unexpected: string[] = []
  const writes: CapturedWrite[] = []
  const journalSnapshots: Record<string, unknown[]> = {}
  const context = page.context()
  await context.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/') || request.method() !== 'GET') {
      unexpected.push(`${request.method()} ${url.href}`)
      return route.abort()
    }
    return route.continue()
  })
  const errors = await financeFixture(page, 'top', { clock: false, contextRoutes: true })
  const financeReads = new Set([
    '/auth/status', '/auth/profile', '/accounts', '/net-worth', '/categories', '/tags', '/templates',
    '/reminders', '/family/members', '/debt/capabilities', '/debt/plans', '/debt/operations',
    '/debt/summary', '/lendings/summary',
  ])
  await context.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (!url.pathname.startsWith('/api/') && request.method() === 'GET') return route.fallback()
    const path = url.pathname.replace(/^\/api\/v1/, '')
    if (url.origin === origin && (
      request.method() === 'GET' && financeReads.has(path)
      || request.method() === 'POST' && path === '/auth/refresh'
    )) return route.fallback()
    unexpected.push(`${request.method()} ${url.href}`)
    return route.abort()
  })
  async function handle(path: string, method: string, action: (route: Route) => Promise<void>) {
    await context.route(url => url.origin === origin && url.pathname === `/api/v1${path}`, async route => {
      if (route.request().method() !== method) return route.fallback()
      await action(route)
    })
  }
  const mockGet = (path: string, data: unknown) => handle(path, 'GET', route => route.fulfill({ json: { code: 0, data } }))
  async function mockWrite(path: string, method: string, action: (route: Route, write: CapturedWrite) => Promise<void>) {
    await handle(path, method, async route => {
      const write = { method, path, raw: route.request().postData(), payload: route.request().postDataJSON() }
      writes.push(write)
      await action(route, write)
    })
  }
  await mockGet('/accounts', {
    list: [bank, card, zeroCard], total_assets: 8800, total_liabilities: 1200, net_assets: 7600,
  })
  await mockGet('/reminders', [])
  await mockGet('/lendings', [lending])
  await mockGet('/lendings/summary', {
    total_receivable: 800, total_payable: 0, net_lending: 800,
    active_lend_out: 1, active_borrow_in: 0, settled_lend_out: 0, settled_borrow_in: 0,
  })
  await page.setViewportSize({ width, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: width === 320 ? 'dark' : 'light' })
  await page.clock.install({ time: new Date('2026-11-05T23:30:00+08:00') })
  audits.set(page, { unexpected, errors, writes, journalSnapshots })
  return { handle, mockGet, mockWrite, writes, journalSnapshots }
}

async function evidence(page: Page, name: string, dialog?: Locator) {
  const surface = dialog ?? page.getByRole('main')
  expect(await surface.evaluate(element => element.scrollWidth <= element.clientWidth + 1), 'content must fit its viewport').toBe(true)
  await page.evaluate(async () => {
    await Promise.all(document.getAnimations()
      .filter(animation => animation.effect?.getComputedTiming().endTime !== Infinity)
      .map(animation => animation.finished.catch(() => undefined)))
  })
  await page.screenshot({ path: test.info().outputPath(`${name}.png`), animations: 'disabled' })
}

function lendingCard(page: Page, name: string) {
  return page.locator('div.group').filter({ has: page.getByRole('heading', { name, exact: true, level: 3 }) })
}

async function containsText(locator: Locator, values: string[]) {
  for (const value of values) await expect(locator).toContainText(value)
}

for (const width of [320, 1440]) {
  test(`F01 account defaults accept zero, reset on unlink, and preserve manual edits at ${width}`, async ({ page }) => {
    const audit = await auditFixture(page, width)
    await page.goto('/#/reminders?view=reminders')
    await page.getByRole('button', { name: '添加提醒', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '添加提醒', exact: true })
    const account = dialog.getByRole('combobox', { name: '提醒关联账户', exact: true })
    const name = dialog.getByRole('textbox', { name: '提醒名称', exact: true })
    const balance = dialog.getByRole('spinbutton', { name: '当前欠款', exact: true })
    const paymentDay = dialog.getByRole('spinbutton', { name: '还款日', exact: true })
    const billingDay = dialog.getByRole('spinbutton', { name: '账单日', exact: true })
    await account.selectOption(card.id)
    await expect(name).toHaveValue(card.name)
    await expect(balance).toHaveValue('1200')
    await expect(paymentDay).toHaveValue('18')
    await expect(billingDay).toHaveValue('8')
    await account.selectOption(zeroCard.id)
    await expect(name).toHaveValue(zeroCard.name)
    await expect(balance).toHaveValue('0')
    await expect(paymentDay).toHaveValue('25')
    await expect(billingDay).toHaveValue('15')
    await evidence(page, `F01-zero-balance-${width}`, dialog)
    await account.selectOption('')
    await expect(name).toHaveValue('')
    await expect(balance).toHaveValue('')
    await expect(paymentDay).toHaveValue('1')
    await expect(billingDay).toHaveValue('')
    await account.selectOption(zeroCard.id)
    await account.selectOption(card.id)
    await expect(balance).toHaveValue('1200')
    await expect(name).toHaveValue(card.name)
    await name.fill('手动核实的提醒名称')
    await balance.fill('777.25')
    await paymentDay.fill('6')
    await billingDay.fill('4')
    await dialog.getByRole('spinbutton', { name: '追踪起点本金', exact: true }).fill('2400')
    for (const selection of [zeroCard.id, '']) {
      await account.selectOption(selection)
      await expect(name).toHaveValue('手动核实的提醒名称')
      await expect(balance).toHaveValue('777.25')
      await expect(paymentDay).toHaveValue('6')
      await expect(billingDay).toHaveValue('4')
      await expect(dialog.getByRole('spinbutton', { name: '追踪起点本金', exact: true })).toHaveValue('2400')
    }
    await evidence(page, `F01-account-switch-${width}`, dialog)
    await dialog.getByRole('button', { name: '关闭添加提醒', exact: true }).click()
    expect(audit.writes).toEqual([])
  })

  test(`F15 F31 credit limit never becomes principal and reminder Enter validates before saving at ${width}`, async ({ page }) => {
    const audit = await auditFixture(page, width)
    await audit.mockGet('/accounts', {
      list: [bank, { ...card, current_balance: 1000 }, zeroCard],
      total_assets: 8800, total_liabilities: 1000, net_assets: 7800,
    })
    await audit.mockGet('/reminders', [{ ...reminder, current_balance: 1000 }])
    await audit.mockGet('/debt/summary', {
      total_debt: 1000, total_paid: 0, total_principal: 50000, progress: 98,
      active_loans: 1, paid_off_loans: 0, next_payment_day: 18, next_payment_name: reminder.name, days_until_next: 13,
    })
    await audit.mockWrite('/reminders', 'POST', (route, write) => route.fulfill({
      json: { code: 0, data: { ...reminder, ...write.payload, id: 'created-reminder' } },
    }))
    await page.goto('/#/reminders?view=reminders')
    const main = page.getByRole('main')
    await expect(main.getByText('记录本金', { exact: true })).toBeVisible()
    await expect(main.getByText('累计记录还款', { exact: true })).toBeVisible()
    await expect(main.getByText(/98\s*%|已偿还\s*\d|还款进度/)).toHaveCount(0)
    await page.getByRole('button', { name: '添加提醒', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '添加提醒', exact: true })
    await dialog.getByRole('combobox', { name: '提醒关联账户', exact: true }).selectOption(card.id)
    await expect(dialog.getByRole('spinbutton', { name: '追踪起点本金', exact: true })).toHaveValue('')
    await expect(dialog.getByRole('spinbutton', { name: '当前欠款', exact: true })).toHaveValue('1000')
    const paymentDay = dialog.getByRole('spinbutton', { name: '还款日', exact: true })
    await paymentDay.fill('32')
    await paymentDay.press('Enter')
    await expect(paymentDay).toBeFocused()
    await expect(paymentDay).toHaveAttribute('aria-invalid', 'true')
    await expect(dialog.getByRole('alert')).toContainText('还款日须为 1 到 31 的整数')
    expect(audit.writes).toEqual([])
    await paymentDay.fill('18')
    const advance = dialog.getByRole('spinbutton', { name: '提前几天提醒', exact: true })
    await advance.fill('366')
    await advance.press('Enter')
    await expect(advance).toBeFocused()
    await expect(advance).toHaveAttribute('aria-invalid', 'true')
    await expect(dialog.getByRole('alert')).toContainText('提前提醒天数须为 0 到 365 的整数')
    expect(audit.writes).toEqual([])
    await advance.fill('3')
    await evidence(page, `F15-F31-principal-validation-${width}`, dialog)
    const name = dialog.getByRole('textbox', { name: '提醒名称', exact: true })
    await name.dispatchEvent('compositionstart')
    expect(await name.evaluate(element => !element.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', bubbles: true, cancelable: true, isComposing: true,
    })))).toBe(true)
    await name.press('Enter')
    await name.dispatchEvent('compositionend')
    await name.press('Enter')
    await expect(dialog).toHaveCount(0)
    expect(audit.writes).toHaveLength(1)
    expect(audit.writes[0]!.payload).toEqual({
      name: card.name, account_id: card.id, loan_type: 'credit_card', payment_day: 18, billing_day: 8,
      advance_days: 3, current_balance: 1000, interest_rate: 18, color: card.color, remark: '', evidence: '',
    })
  })

  test(`F31 regression reminder remark-only edit preserves legal 60-day notice and original fields at ${width}`, async ({ page }) => {
    const audit = await auditFixture(page, width)
    const original = {
      ...reminder, advance_days: 60, amount: 321.09, principal: 4200.5, current_balance: 1234.56,
      interest_rate: 6.25, principal_spending_mode: 'repayment', total_interest: 66.25,
      total_paid: 123.45, interest_paid: 20.75, start_date: '2026-01-31', target_date: '2027-02-28',
      remark: '只允许修改这条备注', evidence: JSON.stringify(['/uploads/reminders/928/agreement-review.pdf']),
    }
    let saved = { ...original }
    const nextRemark = '仅更新备注，保留六十天及原财务字段'
    await audit.handle('/reminders', 'GET', route => route.fulfill({ json: { code: 0, data: [saved] } }))
    await audit.mockGet('/debt/capabilities', {
      contract_version: 1, multiple_plans: true, explicit_allocation: true, reversal: true,
      managed_accounts: 'available', external_cash_interest: false, operation_history: true,
      reminder_spending_policy_version: 1,
    })
    await audit.mockWrite(`/reminders/${original.id}`, 'PATCH', async (route, write) => {
      saved = { ...saved, ...write.payload }
      await route.fulfill({ json: { code: 0, data: saved } })
    })
    await page.goto('/#/reminders?view=reminders')
    const edit = page.getByRole('button', { name: `编辑提醒 ${original.name}`, exact: true })
    await edit.click()
    const dialog = page.getByRole('dialog', { name: '编辑提醒', exact: true })
    const advance = dialog.getByRole('spinbutton', { name: '提前几天提醒', exact: true })
    await expect(advance).toHaveValue('60')
    const readInputs = () => dialog.locator('form input[name]').evaluateAll(inputs => Object.fromEntries(
      inputs.map(element => {
        const input = element as HTMLInputElement
        return [input.name, input.value]
      }),
    ))
    const before = await readInputs()
    await dialog.getByRole('textbox', { name: '备注', exact: true }).fill(nextRemark)
    expect(await readInputs()).toEqual({ ...before, remark: nextRemark })
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(audit.writes).toHaveLength(1)
    expect(audit.writes[0]!.payload).toEqual({
      name: original.name, account_id: original.account_id, loan_type: original.loan_type,
      payment_day: original.payment_day, billing_day: original.billing_day, advance_days: 60,
      amount: original.amount, principal: original.principal, principal_spending_mode: original.principal_spending_mode,
      current_balance: original.current_balance, interest_rate: original.interest_rate,
      start_date: original.start_date, target_date: original.target_date, color: original.color,
      remark: nextRemark, evidence: original.evidence,
    })
    expect(saved).toEqual({ ...original, remark: nextRemark })
    await edit.click()
    await expect(advance).toHaveValue('60')
    await expect(advance).toHaveAttribute('max', '365')
    expect(await readInputs()).toEqual({ ...before, remark: nextRemark })
    await expect(dialog.getByRole('button', { name: '下载附件 agreement-review.pdf', exact: true })).toBeVisible()
    await advance.scrollIntoViewIfNeeded()
    await evidence(page, `F31-regression-reminder-sixty-days-${width}`, dialog)
    await dialog.getByRole('button', { name: '关闭编辑提醒', exact: true }).click()
    expect(audit.writes).toHaveLength(1)
  })

  test(`F31 regression unlinked repayment disables balance sync and retries its original financial request at ${width}`, async ({ page }) => {
    const audit = await auditFixture(page, width)
    const cash = { ...bank, id: 'cash', name: '现金', type: 'cash', current_balance: 1000, initial_balance: 1000 }
    await audit.mockGet('/accounts', {
      list: [bank, cash, card, zeroCard], total_assets: 9800, total_liabilities: 1200, net_assets: 8600,
    })
    let saved = { ...lending }
    await audit.handle('/lendings', 'GET', route => route.fulfill({ json: { code: 0, data: [saved] } }))
    const storageKey = `personal-ledger:pending-repayment:v1:lending:${lending.id}`
    type Snapshot = {
      version: number; kind: string; targetId: string; key: string; attempt: number;
      payload: Record<string, unknown>; owner: { origin: string; apiBase: string; userId: number }
    }
    const attempts: Snapshot[] = []
    audit.journalSnapshots[storageKey] = attempts
    const stored = () => page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), storageKey)
    await audit.mockWrite(`/lendings/${lending.id}/repay`, 'POST', async route => {
      attempts.push(await stored())
      if (attempts.length === 1) return route.fulfill({
        status: 503, json: { code: 50300, message: '模拟未关联账户还款结果待确认' },
      })
      saved = { ...saved, current_balance: 674.25, total_repaid: 325.75 }
      await route.fulfill({ json: { code: 0, data: saved } })
    })
    await page.goto('/#/lendings')
    await lendingCard(page, lending.contact_name).getByRole('button', { name: '还款', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '记录还款', exact: true })
    const account = dialog.getByRole('combobox', { name: '关联账户', exact: true })
    const amount = dialog.getByRole('spinbutton', { name: '还款金额', exact: true })
    const date = dialog.getByLabel('还款日期', { exact: true })
    const sync = dialog.getByRole('checkbox', { name: '同步更新余额', exact: true })
    await amount.fill('125.75')
    await date.fill('2026-11-05T23:30')
    await account.selectOption(cash.id)
    await expect(sync).toBeChecked()
    await account.selectOption({ label: '不关联' })
    await expect(account.locator('option:checked')).toHaveText('不关联')
    await expect(sync).toHaveCount(0)
    await dialog.getByRole('button', { name: '确认还款', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '确认上次还款结果', exact: true })).toBeEnabled()
    await expect(account).toBeDisabled()
    await expect(amount).toBeDisabled()
    await expect(date).toBeDisabled()
    expect(audit.writes).toHaveLength(1)
    const first = attempts[0]!
    expect(first.key).toMatch(/^[0-9a-f-]{36}$/i)
    const expectedPayload = {
      amount: 125.75, record_date: '2026-11-05T15:30:00.000Z',
      remark: '', evidence: '', create_transaction: false,
    }
    expect(first).toEqual({
      version: 1, kind: 'lending', targetId: lending.id, key: first.key, attempt: 1,
      payload: expectedPayload, owner: { origin, apiBase: '/api/v1', userId: 928 },
    })
    expect(audit.writes[0]!.payload).toEqual({ ...expectedPayload, idempotency_key: first.key })
    expect(await stored()).toEqual(first)
    await evidence(page, `F31-regression-unlinked-repayment-pending-${width}`, dialog)
    await dialog.getByRole('button', { name: '关闭记录还款', exact: true }).click()
    await page.getByRole('button', { name: '确认上次还款结果', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '确认上次还款结果', exact: true })).toBeEnabled()
    await expect(account).toBeDisabled()
    await expect(account.locator('option:checked')).toHaveText('不关联')
    await expect(amount).toHaveValue('125.75')
    await expect(date).toHaveValue('2026-11-05T23:30')
    expect(await stored()).toEqual(first)
    await dialog.getByRole('button', { name: '确认上次还款结果', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(attempts).toEqual([first, { ...first, attempt: 2 }])
    expect(audit.writes).toHaveLength(2)
    expect(audit.writes[1]!.payload).toEqual({ ...expectedPayload, idempotency_key: first.key })
    expect(audit.writes[1]!.raw).toBe(audit.writes[0]!.raw)
    expect(await stored()).toBeNull()
    await expect(lendingCard(page, lending.contact_name)).toContainText('¥674.25')
    const originalPending = {
      ...first, key: '7c9e69aa-6e82-463f-95f1-165bb8651321', attempt: 3,
      payload: { ...expectedPayload, amount: 50.25, account_id: cash.id, create_transaction: false },
    }
    await page.evaluate(({ storageKey, pending }) => sessionStorage.setItem(storageKey, JSON.stringify(pending)), {
      storageKey, pending: originalPending,
    })
    await lendingCard(page, lending.contact_name).getByRole('button', { name: '还款', exact: true }).click()
    await expect(account).toHaveValue(cash.id)
    await expect(account).toBeDisabled()
    await expect(sync).not.toBeChecked()
    await expect(sync).toBeDisabled()
    await expect(amount).toHaveValue('50.25')
    expect(await stored()).toEqual(originalPending)
    await dialog.getByRole('button', { name: '关闭记录还款', exact: true }).click()
    expect(audit.writes).toHaveLength(2)
    expect(await stored()).toEqual(originalPending)
  })

  test(`F16 account reminder entry retains scope until explicitly viewing all at ${width}`, async ({ page }) => {
    const audit = await auditFixture(page, width)
    const second = { ...reminder, id: 'reminder-zero', name: '信用卡乙还款提醒', account_id: zeroCard.id, current_balance: 0 }
    await audit.mockGet('/reminders', [reminder, second])
    await page.goto('/#/reminders?account_id=card')
    await page.getByRole('link', { name: '查看还款提醒', exact: true }).click()
    await expect(page).toHaveURL(/account_id=card/)
    await expect(page).toHaveURL(/view=reminders/)
    const main = page.getByRole('main')
    await expect(main.getByRole('status').filter({ hasText: '当前账户：' })).toContainText(`${card.name} · 1 笔提醒`)
    await expect(main.getByText(reminder.name, { exact: true })).toBeVisible()
    await expect(main.getByText(second.name, { exact: true })).toHaveCount(0)
    await evidence(page, `F16-account-scope-${width}`)
    await main.getByRole('button', { name: '查看全部提醒', exact: true }).click()
    await expect(page).not.toHaveURL(/account_id=/)
    await expect(page).toHaveURL(/view=reminders/)
    await expect(main.getByText(reminder.name, { exact: true })).toBeVisible()
    await expect(main.getByText(second.name, { exact: true })).toBeVisible()
    expect(audit.writes).toEqual([])
  })

  test(`F17 repayment records, receipt preview and download, and transaction failures can recover at ${width}`, async ({ page }) => {
    const audit = await auditFixture(page, width)
    const receipt = '/uploads/lendings/928/receipt-review.png'
    const linked = {
      id: 'record-linked', lending_id: lending.id, user_id: 928, type: 'repay', amount: 125.75,
      record_date: '2026-11-03T10:15:00+08:00', account_id: bank.id, transaction_id: 'repayment-transaction',
      remark: '银行还款核对', evidence: JSON.stringify([receipt]), created_at: '2026-11-03T02:15:00Z', updated_at: '2026-11-03T02:15:00Z',
    }
    const unlinked = {
      ...linked, id: 'record-unlinked', amount: 74.25, record_date: '2026-11-04T15:20:00+08:00',
      account_id: null, transaction_id: null, remark: '未关联账户的还款核对', evidence: '',
    }
    let recordReads = 0
    let transactionReads = 0
    const downloadedPaths: string[] = []
    await audit.handle(`/lendings/${lending.id}/records`, 'GET', route => {
      recordReads += 1
      return route.fulfill(recordReads === 1
        ? { status: 503, json: { code: 50300, message: '模拟逐笔还款记录读取失败' } }
        : { json: { code: 0, data: [linked, unlinked] } })
    })
    await audit.handle('/transactions/repayment-transaction', 'GET', route => {
      transactionReads += 1
      return route.fulfill(transactionReads === 1
        ? { status: 503, json: { code: 50300, message: '模拟关联交易读取失败' } }
        : { json: { code: 0, data: {
          id: 'repayment-transaction', type: 'income', amount: 125.75, account_id: bank.id, account: bank,
          category_id: null, to_account_id: null, transaction_date: linked.record_date, remark: '借贷还款实际关联流水',
          source: 'lending', lending_id: lending.id, images: JSON.stringify([receipt]), tags: '[]',
          spending_amount: 0, edit_version: 'repayment-detail-version-1',
        } } })
    })
    await audit.handle('/upload/download', 'GET', route => {
      downloadedPaths.push(new URL(route.request().url()).searchParams.get('path') || '')
      return route.fulfill({
        contentType: 'image/png',
        body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9d0AAAAASUVORK5CYII=', 'base64'),
      })
    })
    await page.goto('/#/lendings')
    await lendingCard(page, lending.contact_name).getByRole('button', { name: '还款记录', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '还款记录', exact: true })
    await expect(dialog.getByRole('alert')).toContainText('模拟逐笔还款记录读取失败')
    expect(recordReads).toBe(1)
    await dialog.getByRole('button', { name: '重新加载还款记录', exact: true }).click()
    const articles = dialog.locator('article')
    await expect(articles).toHaveCount(2)
    expect(recordReads).toBe(2)
    await containsText(articles.nth(0), ['¥74.25', '2026-11-04 15:20', '未关联账户', '未生成关联账本交易'])
    await containsText(articles.nth(1), ['¥125.75', '2026-11-03 10:15', bank.name, linked.remark])
    await expect(dialog.getByRole('button', { name: /移除附件|上传凭证/ })).toHaveCount(0)
    await articles.nth(1).getByRole('button', { name: '预览附件 receipt-review.png', exact: true }).click()
    const preview = page.getByRole('dialog', { name: '附件预览', exact: true })
    const image = preview.getByRole('img', { name: '凭证图片预览', exact: true })
    await expect(image).toBeVisible()
    await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(1)
    await evidence(page, `F17-receipt-preview-${width}`, preview)
    await preview.getByRole('button', { name: '关闭附件预览', exact: true }).click()
    const download = page.waitForEvent('download')
    await articles.nth(1).getByRole('button', { name: '下载附件 receipt-review.png', exact: true }).click()
    const downloaded = await download
    expect(downloaded.suggestedFilename()).toBe('receipt-review.png')
    expect(await downloaded.failure()).toBeNull()
    expect(downloadedPaths.length).toBeGreaterThanOrEqual(2)
    expect(downloadedPaths.every(path => path === receipt)).toBe(true)
    await articles.nth(1).getByRole('button', { name: '查看关联交易', exact: true }).click()
    const detail = dialog.getByRole('region', { name: '关联交易详情', exact: true })
    await expect(detail.getByRole('alert')).toContainText('模拟关联交易读取失败')
    await expect(articles).toHaveCount(2)
    expect(transactionReads).toBe(1)
    await detail.getByRole('button', { name: '重新加载关联交易', exact: true }).click()
    await containsText(detail, ['收入', '¥125.75', bank.name, '2026-11-03 10:15', '借贷还款实际关联流水', '计入消费 ¥0.00'])
    await expect(detail.getByRole('button', { name: '下载附件 receipt-review.png', exact: true })).toBeVisible()
    expect(transactionReads).toBe(2)
    await detail.scrollIntoViewIfNeeded()
    await evidence(page, `F17-records-and-linked-transaction-${width}`, dialog)
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await expect(lendingCard(page, lending.contact_name).getByRole('button', { name: '还款记录', exact: true })).toBeFocused()
    expect(audit.writes).toEqual([])
  })

  test(`F18 due labels use Shanghai calendar days and settled entries stay settled at ${width}`, async ({ page }) => {
    const audit = await auditFixture(page, width)
    await audit.mockGet('/lendings', [
      { ...lending, id: 'tomorrow', contact_name: '次日凌晨到期' },
      { ...lending, id: 'today-future', contact_name: '今天稍后到期', due_date: '2026-11-05T23:45:00+08:00' },
      { ...lending, id: 'today-past', contact_name: '今天已经到期', due_date: '2026-11-05T00:30:00+08:00' },
      { ...lending, id: 'yesterday', contact_name: '昨天到期', due_date: '2026-11-04T23:45:00+08:00' },
      { ...lending, id: 'settled', contact_name: '已经结清的历史借贷', due_date: '2026-11-01T00:30:00+08:00',
        current_balance: 0, total_repaid: 1000, is_settled: true, settled_at: '2026-11-05T10:00:00+08:00' },
    ])
    await page.goto('/#/lendings')
    await expect(lendingCard(page, '次日凌晨到期')).toContainText('1 天后到期')
    await expect(lendingCard(page, '次日凌晨到期')).not.toContainText('今天')
    await expect(lendingCard(page, '今天稍后到期')).toContainText('今天到期')
    await expect(lendingCard(page, '今天已经到期')).toContainText('今天已到期')
    await expect(lendingCard(page, '昨天到期')).toContainText('逾期 1 天')
    await evidence(page, `F18-calendar-days-${width}`)
    await page.getByRole('button', { name: '已结清', exact: true }).click()
    const settled = lendingCard(page, '已经结清的历史借贷')
    await expect(settled).toContainText('已结清 2026/11/05')
    await expect(settled).not.toContainText(/逾期|天后到期|今天到期/)
    await expect(settled.getByRole('button', { name: '还款', exact: true })).toHaveCount(0)
    await expect(settled.getByRole('button', { name: '还款记录', exact: true })).toBeVisible()
    await evidence(page, `F18-settled-${width}`)
    expect(audit.writes).toEqual([])
  })

  test(`F13 failed refresh keeps prior workspace and retries the exact pending command at ${width}`, async ({ page }) => {
    const audit = await auditFixture(page, width)
    const pending = {
      version: 1, userId: 928, kind: 'interest', target: plan.id,
      key: 'e67be75a-f9ec-4052-90b4-7ae001bb9928', attempt: 3,
      payload: { amount: 23.45, occurred_at: '2026-11-03T02:15:00.000Z' },
    }
    const storageKey = 'personal-ledger:debt-write:v1:928'
    await page.addInitScript(({ storageKey, pending }) => sessionStorage.setItem(storageKey, JSON.stringify(pending)), { storageKey, pending })
    let refreshFailed = false
    let failedReads = 0
    let confirmed = false
    const attempts: unknown[] = []
    audit.journalSnapshots[storageKey] = attempts
    await audit.handle('/accounts', 'GET', route => route.fulfill({ json: { code: 0, data: {
      list: [bank, {
        ...card, debt_tracking_mode: 'managed', debt_unclassified: 0, unplanned_debt: 400,
        unapplied_payment: 0, current_balance: confirmed ? 2483.45 : 2460,
      }, zeroCard],
      total_assets: 8800, total_liabilities: confirmed ? 2483.45 : 2460, net_assets: confirmed ? 6316.55 : 6340,
    } } }))
    await audit.handle('/debt/plans', 'GET', route => {
      if (refreshFailed) {
        failedReads += 1
        return route.fulfill({ status: 503, json: { code: 50300, message: '模拟分期刷新失败' } })
      }
      return route.fulfill({ json: { code: 0, data: [{ ...plan, interest_balance: confirmed ? 83.45 : 60 }] } })
    })
    await audit.mockWrite(`/debt/plans/${plan.id}/interest`, 'POST', async route => {
      attempts.push(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), storageKey))
      if (attempts.length === 1) return route.fulfill({ status: 503, json: { code: 50300, message: '模拟原操作结果待确认' } })
      confirmed = true
      await route.fulfill({ json: { code: 0, data: {
        id: 'confirmed-interest', kind: 'interest_charge', account_id: card.id, standalone_plan_id: null,
        source_account_id: null, source_kind: '', amount: 23.45, unapplied_amount: 0, unplanned_payment: 0,
        payment_id: null, reversal_of: null, reversed_by: null,
        occurred_at: pending.payload.occurred_at, created_at: pending.payload.occurred_at,
      } } })
    })
    const stored = () => page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), storageKey)
    await page.goto('/#/reminders')
    const article = page.getByRole('article', { name: '分期 家电分期', exact: true })
    const confirmation = page.getByRole('button', { name: '确认上次操作结果', exact: true })
    await expect(article).toBeVisible()
    await expect(confirmation).toBeEnabled()
    expect(await stored()).toEqual(pending)
    refreshFailed = true
    await page.getByRole('button', { name: '刷新分期数据', exact: true }).click()
    await expect(page.getByRole('alert').filter({ hasText: '模拟分期刷新失败' })).toContainText('已加载的内容仍保留，新的财务操作暂已停用。')
    expect(failedReads).toBe(1)
    await expect(article).toBeVisible()
    await containsText(article, ['¥2,000.00', '¥60.00'])
    await expect(page.getByRole('button', { name: '新建计划', exact: true })).toBeDisabled()
    await expect(confirmation).toBeEnabled()
    expect(await stored()).toEqual(pending)
    await evidence(page, `F13-stale-workspace-and-pending-${width}`)
    await article.scrollIntoViewIfNeeded()
    await evidence(page, `F13-preserved-plan-${width}`)
    await confirmation.click()
    await expect(page.getByRole('alert').filter({ hasText: '模拟原操作结果待确认' })).toBeVisible()
    await expect(confirmation).toBeEnabled()
    expect(await stored()).toEqual({ ...pending, attempt: 4 })
    refreshFailed = false
    await confirmation.click()
    await expect(confirmation).toHaveCount(0)
    await expect(article).toContainText('¥83.45')
    await expect(page.getByRole('button', { name: '新建计划', exact: true })).toBeEnabled()
    expect(await stored()).toBeNull()
    expect(attempts).toEqual([{ ...pending, attempt: 4 }, { ...pending, attempt: 5 }])
    expect(audit.writes).toHaveLength(2)
    expect(audit.writes.map(write => write.payload)).toEqual([
      { ...pending.payload, idempotency_key: pending.key }, { ...pending.payload, idempotency_key: pending.key },
    ])
    expect(audit.writes[1]!.raw).toBe(audit.writes[0]!.raw)
  })

  test(`F31 lending Enter validates and an uncertain creation preserves key, payload, and attempt at ${width}`, async ({ page }) => {
    const audit = await auditFixture(page, width)
    const storageKey = 'personal-ledger:lending-creation-write:v1:928'
    const attempts: Array<{ key: string; attempt: number; payload: Record<string, unknown> }> = []
    audit.journalSnapshots[storageKey] = attempts
    await audit.mockWrite('/lendings', 'POST', async (route, write) => {
      attempts.push(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), storageKey))
      await route.fulfill(attempts.length === 1
        ? { status: 503, json: { code: 50300, message: '模拟借贷创建结果待确认' } }
        : { json: { code: 0, data: { ...lending, ...write.payload, id: 'created-lending', current_balance: 250.75, total_repaid: 0 } } })
    })
    await page.goto('/#/lendings')
    await page.getByRole('button', { name: '记一笔借出', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '记一笔借出', exact: true })
    const name = dialog.getByRole('textbox', { name: '联系人姓名', exact: true })
    const principal = dialog.getByRole('spinbutton', { name: '借贷本金', exact: true })
    await expect(dialog.getByRole('button', { name: '确认', exact: true })).toBeEnabled()
    await name.press('Enter')
    await expect(name).toBeFocused()
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(audit.writes).toEqual([])
    await name.fill('核对借贷创建')
    await principal.fill('-1')
    await principal.press('Enter')
    await expect(principal).toBeFocused()
    await expect(principal).toHaveAttribute('aria-invalid', 'true')
    expect(audit.writes).toEqual([])
    await principal.fill('250.75')
    await dialog.getByRole('textbox', { name: '备注', exact: true }).fill('保留原财务请求')
    await dialog.getByLabel('借贷发生日期', { exact: true }).fill('2026-11-05T23:30')
    await dialog.getByLabel('还款截止日', { exact: true }).fill('2026-11-06T00:30')
    await name.dispatchEvent('compositionstart')
    expect(await name.evaluate(element => !element.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', bubbles: true, cancelable: true, isComposing: true,
    })))).toBe(true)
    await name.press('Enter')
    expect(audit.writes).toEqual([])
    await name.dispatchEvent('compositionend')
    await name.press('Enter')
    await expect(dialog.getByRole('button', { name: '重试确认结果', exact: true })).toBeEnabled()
    await expect(name).toBeDisabled()
    await expect(principal).toBeDisabled()
    expect(audit.writes).toHaveLength(1)
    const first = attempts[0]!
    expect(first.key).toMatch(/^[0-9a-f-]{36}$/i)
    expect(first.attempt).toBe(1)
    const expectedPayload = {
      type: 'lend_out', contact_name: '核对借贷创建', contact_phone: '', contact_remark: '',
      principal: 250.75, lend_date: '2026-11-05T15:30:00.000Z', due_date: '2026-11-05T16:30:00.000Z',
      remark: '保留原财务请求', evidence: '', create_transaction: false, idempotency_key: first.key,
    }
    expect(first.payload).toEqual(expectedPayload)
    expect(audit.writes[0]!.payload).toEqual(expectedPayload)
    await evidence(page, `F31-pending-creation-${width}`, dialog)
    await dialog.getByRole('button', { name: '关闭记一笔借出', exact: true }).click()
    await page.getByRole('button', { name: '继续确认新建借贷', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '重试确认结果', exact: true })).toBeEnabled()
    await expect(name).toHaveValue('核对借贷创建')
    await expect(principal).toHaveValue('250.75')
    expect(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), storageKey)).toEqual(first)
    await dialog.getByRole('button', { name: '重试确认结果', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(attempts).toEqual([first, { ...first, attempt: 2 }])
    expect(audit.writes).toHaveLength(2)
    expect(audit.writes[1]!.payload).toEqual(expectedPayload)
    expect(audit.writes[1]!.raw).toBe(audit.writes[0]!.raw)
    expect(await page.evaluate(key => sessionStorage.getItem(key), storageKey)).toBeNull()
  })
}
