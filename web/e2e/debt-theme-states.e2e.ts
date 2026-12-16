import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'
import { THEME_IDS } from '../src/design-system/themes/contract'

test.use({ serviceWorkers: 'block' })
const longName = '家庭分期Installment'.repeat(12)
const plan = { id: 'plan', account_id: 'card', name: longName, original_principal: 123456789012.34,
  opening_principal: 123456789012.34, principal_balance: 123456789012.34, interest_balance: 1234567890.12,
  estimated_interest: 1234567890.12, principal_paid: 1234567890.12, interest_paid: 1234567890.12,
  status: 'active', version: 7, created_at: '2026-11-06T01:00:00Z' }
const payment = { id: 'payment', kind: 'payment', account_id: 'card', standalone_plan_id: null,
  source_account_id: 'bank', source_kind: 'account', amount: 123456789012.34, unapplied_amount: 0,
  unplanned_payment: 0, payment_id: null, reversal_of: null, reversed_by: null,
  occurred_at: '2026-11-06T01:00:00Z', created_at: '2026-11-06T01:00:00Z' }
const receipt = { operation: payment, allocations: [], account_effects: [], transactions: [],
  unallocated_amount: 123456789012.34, active_allocations: [] }
async function setup(page: Page) {
  const errors = await financeFixture(page, 'top', { contextRoutes: true, clock: false })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const requests: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(`${request.method()} ${new URL(request.url()).pathname}`)
  })
  const get = async (path: string, data: unknown) => page.context().route(url => url.pathname === `/api/v1${path}`, async route => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ json: { code: 0, data } })
  })
  await get('/debt/plans', [plan]); await get('/debt/operations', [payment]); await get('/debt/operations/payment', receipt)
  return { errors, requests, get }
}
async function preview(page: Page, theme: string, scheme: string) {
  await page.evaluate(({ theme, scheme }) => {
    const root = document.documentElement
    root.dataset.ledgerTheme = theme; root.dataset.ledgerScheme = scheme
    root.classList.toggle('dark', scheme === 'dark'); root.style.colorScheme = scheme
  }, { theme, scheme })
}
async function matchesToken(target: Locator, property: 'color' | 'backgroundColor' | 'outlineColor', token: string) {
  const values = await target.evaluate((element, { property, token }) => {
    const probe = document.createElement('span'); probe.style.color = getComputedStyle(element).getPropertyValue(token); element.parentElement!.append(probe)
    const expected = getComputedStyle(probe).color; probe.remove()
    return { actual: getComputedStyle(element)[property], expected }
  }, { property, token })
  expect(values.actual).toBe(values.expected)
}
async function amountsFit(target: Locator) {
  expect(await target.evaluateAll(elements => elements.flatMap(element => {
    const range = document.createRange(); range.selectNodeContents(element)
    const rects = [...range.getClientRects()], own = element.getBoundingClientRect()
    let bad = rects.some(rect => rect.left < own.left - 1 || rect.right > own.right + 1 || rect.left < -1 || rect.right > innerWidth + 1)
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (!['hidden', 'clip', 'auto', 'scroll'].includes(getComputedStyle(parent).overflowX)) continue
      const box = parent.getBoundingClientRect()
      bad ||= rects.some(rect => rect.left < box.left - 1 || rect.right > box.right + 1)
    }
    return bad ? [element.textContent] : []
  }))).toEqual([])
}
function noWrites(requests: string[]) { expect(requests.filter(request => !request.startsWith('GET ') && !request.endsWith('/auth/refresh'))).toEqual([]) }

for (const width of [320, 390, 768, 1440]) {
  test(`debt four themes preserve payment draft and show long balances at ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    const audit = await setup(page)
    await page.goto('/#/reminders?account_id=card')
    const card = page.getByRole('article', { name: `分期 ${longName}`, exact: true })
    await expect(card).toBeVisible()
    const overview = page.getByRole('region', { name: '分期余额概览' })
    await expect(overview.locator('.debt-balance-raw li').filter({ hasText: '待还本金' }).locator('strong')).toHaveText('¥123,456,789,012.34')
    await expect(overview.getByRole('status')).toContainText('相差')
    await expect(overview.getByRole('img')).toHaveCount(0)
    await amountsFit(page.locator('.debt-workspace .font-nums, .debt-figure'))
    const pay = page.getByRole('button', { name: '登记付款', exact: true })
    await pay.click()
    const dialog = page.getByRole('dialog', { name: '登记付款', exact: true })
    await dialog.getByLabel('付款账户', { exact: true }).selectOption('bank')
    await dialog.getByLabel('本次付款金额', { exact: true }).fill('120')
    const principal = dialog.getByLabel(`${longName} 本金`, { exact: true })
    await principal.fill('100')
    await dialog.getByLabel(`${longName} 已入账利息`, { exact: true }).fill('10')
    await dialog.getByLabel(`${longName} 当次利息`, { exact: true }).fill('10')
    await principal.focus()
    const confirm = dialog.getByRole('button', { name: '确认付款', exact: true })
    await expect(confirm).toBeEnabled()
    const beforeRequests = [...audit.requests]
    const beforeStorage = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }))
    for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
      await preview(page, theme, scheme)
      await expect(principal).toHaveValue('100'); await expect(principal).toBeFocused()
      await expect(dialog.getByLabel('本次付款金额', { exact: true })).toHaveValue('120')
      await expect(dialog.getByLabel(`${longName} 已入账利息`, { exact: true })).toHaveValue('10')
      await expect(dialog.getByLabel(`${longName} 当次利息`, { exact: true })).toHaveValue('10')
      await matchesToken(principal, 'color', '--ledger-text')
      await matchesToken(principal, 'outlineColor', '--ledger-focus-ring')
      await matchesToken(confirm, 'backgroundColor', '--ledger-action')
      await matchesToken(confirm, 'color', '--ledger-text-on-action')
      await amountsFit(dialog.locator('.debt-allocation-summary strong'))
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      expect(await principal.evaluate(el => el.clientWidth)).toBeGreaterThan(width === 320 ? 180 : 100)
      await page.screenshot({ path: info.outputPath(`debt-${width}-${theme}-${scheme}.png`) })
    }
    expect(audit.requests).toEqual(beforeRequests)
    expect(await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }))).toEqual(beforeStorage)
    await dialog.getByLabel('本次付款金额', { exact: true }).fill('121')
    await expect(confirm).toBeDisabled()
    await matchesToken(confirm, 'color', '--ledger-text-disabled')
    await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0); await expect(pay).toBeFocused()
    const amounts = page.locator('.debt-workspace .font-nums, .debt-figure')
    await amounts.evaluateAll(elements => {
      const sizes = elements.map(el => parseFloat(getComputedStyle(el).fontSize) * 2)
      elements.forEach((el, index) => (el as HTMLElement).style.fontSize = `${sizes[index]}px`)
    })
    await amountsFit(amounts)
    noWrites(audit.requests); expect(audit.errors).toEqual([])
  })

  test(`debt receipt and allocation read failures retry in place at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 })
    const audit = await setup(page)
    let calls = 0
    await page.context().route('**/api/v1/debt/operations/payment', async route => {
      calls += 1
      await route.fulfill(calls === 1 || calls === 3
        ? { status: 503, json: { code: 50300, message: '原付款读取失败' } }
        : { json: { code: 0, data: receipt } })
    })
    await page.goto('/#/reminders?account_id=card')
    const trigger = page.getByRole('button', { name: '查看凭证 登记付款 payment', exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: '分期操作凭证', exact: true })
    const retry = dialog.getByRole('button', { name: '重新加载凭证', exact: true })
    await expect(retry).toBeVisible()
    for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
      await preview(page, theme, scheme)
      await matchesToken(dialog.getByRole('alert'), 'color', '--ledger-error-text')
    }
    await retry.focus(); await page.keyboard.press('Enter')
    await expect(dialog).toContainText('凭证号 payment')
    await expect(retry).toBeFocused()
    await amountsFit(dialog.locator('.font-nums'))
    await dialog.getByRole('button', { name: '分配付款', exact: true }).click()
    const allocation = page.getByRole('dialog', { name: '分配付款', exact: true })
    await expect(allocation.getByRole('alert')).toContainText('原付款读取失败')
    await expect(allocation.getByLabel(`${longName} 本金`, { exact: true })).toHaveCount(0)
    await expect(allocation.getByRole('button', { name: '确认分配', exact: true })).toBeDisabled()
    const retryAllocation = allocation.getByRole('button', { name: '重新核对付款额度', exact: true })
    await retryAllocation.focus(); await page.keyboard.press('Enter')
    await expect(retryAllocation).toBeFocused()
    await expect(allocation.getByLabel(`${longName} 本金`, { exact: true })).toBeVisible()
    await allocation.getByLabel(`${longName} 本金`, { exact: true }).fill('12.34')
    await page.keyboard.press('Escape'); await expect(allocation).toHaveCount(0); await expect(trigger).toBeFocused()
    expect(calls).toBe(4); noWrites(audit.requests); expect(audit.errors).toEqual([])
  })
}

for (const movedAway of [false, true]) {
  test(`last receipt page restores focus only while the user stays in its task, movedAway=${movedAway}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 850 })
    const audit = await setup(page)
    const initial = Array.from({ length: 100 }, (_, index) => ({ ...payment, id: `receipt-${index}`, amount: 1 }))
    let release!: () => void
    const cursors: (string | null)[] = []
    await page.context().route(url => url.pathname === '/api/v1/debt/operations', async route => {
      const before = new URL(route.request().url()).searchParams.get('before'); cursors.push(before)
      if (before) await new Promise<void>(resolve => { release = resolve })
      await route.fulfill({ json: { code: 0, data: before ? [{ ...payment, id: 'last-receipt', amount: 1 }] : initial } })
    })
    await page.goto('/#/reminders?account_id=card')
    const history = page.getByRole('region', { name: '分期操作记录', exact: true })
    const more = history.getByRole('button', { name: '加载更早凭证', exact: true })
    await more.focus(); await page.keyboard.press('Enter'); await expect(more).toBeDisabled()
    await expect.poll(() => typeof release).toBe('function')
    const other = page.getByRole('button', { name: '新建计划', exact: true })
    if (movedAway) await other.focus()
    release()
    await expect(more).toHaveCount(0)
    await expect(history.getByRole('button', { name: '查看凭证 登记付款 last-receipt', exact: true })).toHaveCount(1)
    await expect(movedAway ? other : history).toBeFocused()
    expect(cursors).toEqual([null, 'receipt-99'])
    noWrites(audit.requests); expect(audit.errors).toEqual([])
  })
}

test('debt failed refresh preserves original pending through theme and section switches and recovers read focus', async ({ page }) => {
  const audit = await setup(page)
  const key = 'personal-ledger:debt-write:v1:928'
  const original = JSON.stringify({ version: 1, userId: 928, kind: 'interest', target: 'plan',
    key: '8d1f817f-8eb3-4753-9df0-26f19c876f32', attempt: 3, payload: { amount: 23.45 } })
  await page.addInitScript(({ key, original }) => sessionStorage.setItem(key, original), { key, original })
  let fail = false
  await page.context().route('**/api/v1/debt/plans*', route => route.fulfill(fail
    ? { status: 503, json: { code: 50300, message: '分期读取暂不可用' } }
    : { json: { code: 0, data: [plan] } }))
  await page.goto('/#/reminders?account_id=card')
  await expect(page.getByRole('button', { name: '确认上次操作结果', exact: true })).toBeEnabled()
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    await expect(page.getByRole('button', { name: '新建计划', exact: true })).toBeDisabled()
    await matchesToken(page.getByRole('button', { name: '新建计划', exact: true }), 'color', '--ledger-text-disabled')
  }
  const beforeReads = audit.requests.filter(request => request.includes('/debt/plans')).length
  await page.getByRole('button', { name: '还款提醒', exact: true }).click()
  await page.getByRole('button', { name: '账户与分期', exact: true }).click()
  expect(audit.requests.filter(request => request.includes('/debt/plans'))).toHaveLength(beforeReads)
  fail = true
  await page.getByRole('button', { name: '刷新分期数据', exact: true }).click()
  const retry = page.getByRole('button', { name: '重新加载', exact: true })
  await expect(retry).toBeVisible()
  await expect(page.getByRole('article', { name: `分期 ${longName}`, exact: true })).toBeVisible()
  expect(await page.evaluate(key => sessionStorage.getItem(key), key)).toBe(original)
  fail = false
  await retry.focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '账户与分期', exact: true })).toBeFocused()
  expect(await page.evaluate(key => sessionStorage.getItem(key), key)).toBe(original)
  noWrites(audit.requests); expect(audit.errors).toEqual([])
})
