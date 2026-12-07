import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'
import { THEME_IDS } from '../src/design-system/themes/contract'

test.use({ serviceWorkers: 'block' })
const longTitle = '长期应收Receivable'.repeat(12)
const source = { source_type: 'lending', source_id: 'loan', source_revision: 'a'.repeat(64), decision_revision: 0,
  title: longTitle, side: 'asset', amount: 123456789012.34, deleted: false, can_include: true,
  decision: 'pending', pending_reason: 'unconfirmed' }
const snapshot = {
  contract_version: 1, scope: 'current_confirmed_financial', as_of: '2026-11-06',
  account_assets: 700, account_liabilities: 0, account_net_assets: 700,
  confirmed_receivable: 123456788312.34, confirmed_payable: 0, confirmed_net_worth: 123456789012.34,
  extended_net_worth: null, coverage: 'pending', pending_count: 1, account_component_count: 1,
  candidates: [source], representation_targets: [{ source_type: 'account', source_id: 'bank',
    title: '已登记应收账户'.repeat(12), side: 'asset', amount: 123456789012.34, revision: 'b'.repeat(64) }],
}
async function setup(page: Page) {
  const errors = await financeFixture(page, 'top', { contextRoutes: true, clock: false })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const requests: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(`${request.method()} ${new URL(request.url()).pathname}`)
  })
  await page.context().route('**/api/v1/net-worth', async route => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ json: { code: 0, data: snapshot } })
  })
  return { errors, requests }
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
  const clipped = await target.evaluateAll(elements => elements.flatMap(element => {
    const range = document.createRange(); range.selectNodeContents(element)
    const rects = [...range.getClientRects()]
    const own = element.getBoundingClientRect()
    const bad = rects.some(rect => rect.left < own.left - 1 || rect.right > own.right + 1 || rect.left < -1 || rect.right > innerWidth + 1)
    let clipped = false
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (!['hidden', 'clip', 'auto', 'scroll'].includes(getComputedStyle(parent).overflowX)) continue
      const box = parent.getBoundingClientRect()
      clipped ||= rects.some(rect => rect.left < box.left - 1 || rect.right > box.right + 1)
    }
    return bad || clipped ? [element.textContent] : []
  }))
  expect(clipped).toEqual([])
}

for (const width of [320, 390, 768, 1440]) {
  test(`net worth four themes preserve declaration, focus and long amounts at ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    const audit = await setup(page)
    await page.goto('/#/accounts')
    const panel = page.getByRole('region', { name: '当前扩展金融净值' })
    await expect(panel.getByTestId('confirmed-net-worth')).toHaveText('¥123,456,789,012.34')
    await amountsFit(panel.locator('.net-worth-metrics strong'))
    const trigger = panel.getByRole('button', { name: '核对净值来源', exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: '核对净值来源', exact: true })
    const candidate = dialog.getByRole('button', { name: `核对 ${longTitle}`, exact: true })
    await candidate.click()
    await dialog.getByRole('radio', { name: '已由其他记录表达', exact: true }).check()
    const target = dialog.getByLabel('由哪条记录表达', { exact: true })
    await target.selectOption('account:bank')
    await dialog.getByRole('checkbox').check()
    await target.focus()
    await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab')
    const beforeRequests = [...audit.requests]
    const beforeStorage = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }))
    for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
      await preview(page, theme, scheme)
      await expect(target).toHaveValue('account:bank')
      await expect(target).toBeFocused()
      await expect(dialog.getByRole('checkbox')).toBeChecked()
      await expect(dialog.getByRole('button', { name: '保存确认', exact: true })).toBeEnabled()
      await matchesToken(candidate, 'backgroundColor', '--ledger-selection')
      await matchesToken(target, 'color', '--ledger-text')
      await matchesToken(target, 'outlineColor', '--ledger-focus-ring')
      await amountsFit(dialog.locator('.net-worth-source-amount'))
      expect(await dialog.locator('.net-worth-source-amount').evaluate(element => {
        const range = document.createRange(); range.selectNodeContents(element)
        return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size
      }), 'long amount must remain readable rather than a column of individual digits').toBeLessThanOrEqual(2)
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      await page.screenshot({ path: info.outputPath(`networth-${width}-${theme}-${scheme}.png`) })
    }
    expect(audit.requests).toEqual(beforeRequests)
    expect(await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }))).toEqual(beforeStorage)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await panel.locator('.net-worth-metrics strong').evaluateAll(elements => {
      const sizes = elements.map(el => parseFloat(getComputedStyle(el).fontSize) * 2)
      elements.forEach((el, index) => (el as HTMLElement).style.fontSize = `${sizes[index]}px`)
    })
    await amountsFit(panel.locator('.net-worth-metrics strong'))
    expect(audit.errors).toEqual([])
  })

  test(`net worth errors retry with focus and close to fallback after its trigger disappears at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 })
    const audit = await setup(page)
    let fail = true
    await page.context().route('**/api/v1/net-worth', route => route.fulfill(fail
      ? { status: 503, json: { code: 50300, message: '来源暂不可用' } }
      : { json: { code: 0, data: snapshot } }))
    await page.goto('/#/accounts')
    const panel = page.getByRole('region', { name: '当前扩展金融净值' })
    const retry = panel.getByRole('button', { name: '重新加载扩展净值', exact: true })
    await expect(retry).toBeVisible()
    fail = false
    await retry.focus(); await page.keyboard.press('Enter')
    await expect(retry).toHaveCount(0); await expect(panel).toBeFocused()
    await panel.getByRole('button', { name: '核对净值来源', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '核对净值来源', exact: true })
    fail = true
    const refresh = dialog.getByRole('button', { name: '重新加载并核对', exact: true })
    await refresh.focus(); await page.keyboard.press('Enter')
    await expect(dialog.getByRole('alert')).toContainText('扩展净值暂不可用')
    await expect(refresh).toBeFocused()
    for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
      await preview(page, theme, scheme)
      await matchesToken(dialog.getByRole('alert'), 'color', '--ledger-error-text')
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0); await expect(panel).toBeFocused()
    expect(audit.requests.filter(request => !request.startsWith('GET ') && !request.endsWith('/auth/refresh'))).toEqual([])
    expect(audit.errors).toEqual([])
  })
}

test('pending net worth survives themes and failed refresh without changing nonce, payload, version or attempt', async ({ page }) => {
  const audit = await setup(page)
  const origin = new URL(process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550').origin
  const owner = JSON.stringify([origin, '/api/v1', 928])
  const key = `personal-ledger:net-worth-decision:v1:${encodeURIComponent(owner)}`
  const original = JSON.stringify({ version: 1, owner, nonce: 'original-networth', attempt: 3,
    payload: { source_type: 'lending', source_id: 'loan', source_revision: 'a'.repeat(64), expected_revision: 0, decision: 'include' } })
  await page.addInitScript(({ key, original }) => localStorage.setItem(key, original), { key, original })
  await page.goto('/#/accounts')
  await page.getByRole('button', { name: '核对净值来源', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '核对净值来源' })
  await expect(dialog.getByRole('button', { name: '重试同一确认', exact: true })).toBeEnabled()
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    await expect(dialog.getByRole('button', { name: `核对 ${longTitle}`, exact: true })).toBeDisabled()
    await matchesToken(dialog.getByRole('button', { name: `核对 ${longTitle}`, exact: true }), 'color', '--ledger-text-disabled')
  }
  await page.context().route('**/api/v1/net-worth', route => route.fulfill({ status: 503, json: { code: 50300, message: '读取失败' } }))
  await dialog.getByRole('button', { name: '重新加载并核对', exact: true }).click()
  await expect(dialog.getByRole('alert').filter({ hasText: '扩展净值暂不可用' })).toBeVisible()
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(original)
  expect(audit.requests.filter(request => request.endsWith('/decisions'))).toEqual([])
  expect(audit.errors).toEqual([])
})

test('net worth delayed retry respects a user moving focus to another task', async ({ page }) => {
  await setup(page)
  let retrying = false, release!: () => void
  await page.context().route('**/api/v1/net-worth', async route => {
    if (!retrying) return route.fulfill({ status: 503, json: { code: 50300, message: '读取失败' } })
    await new Promise<void>(resolve => { release = resolve })
    await route.fulfill({ json: { code: 0, data: snapshot } })
  })
  await page.goto('/#/accounts')
  const retry = page.getByRole('button', { name: '重新加载扩展净值', exact: true })
  await expect(retry).toBeVisible()
  retrying = true
  await retry.focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: '当前扩展金融净值' })).toHaveAttribute('aria-busy', 'true')
  await expect.poll(() => typeof release).toBe('function')
  const other = page.getByRole('heading', { name: '账户', exact: true, level: 1 })
  await other.evaluate(el => { (el as HTMLElement).tabIndex = -1; (el as HTMLElement).focus() })
  release()
  await expect(retry).toHaveCount(0)
  await expect(other).toBeFocused()
})

test('journal read recovery keeps keyboard focus inside the task and preserves original pending bytes', async ({ page }) => {
  const audit = await setup(page)
  const origin = new URL(process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550').origin
  const owner = JSON.stringify([origin, '/api/v1', 928])
  const key = `personal-ledger:net-worth-decision:v1:${encodeURIComponent(owner)}`
  const original = JSON.stringify({ version: 1, owner, nonce: 'read-recovery', attempt: 2,
    payload: { source_type: 'lending', source_id: 'loan', source_revision: 'a'.repeat(64), expected_revision: 0, decision: 'include' } })
  await page.addInitScript(({ key, original }) => {
    localStorage.setItem(key, original)
    const get = Storage.prototype.getItem
    ;(window as unknown as { journalReadable: boolean }).journalReadable = false
    Storage.prototype.getItem = function (name: string) {
      if (name === key && !(window as unknown as { journalReadable: boolean }).journalReadable) throw Error('temporary journal read failure')
      return get.call(this, name)
    }
  }, { key, original })
  await page.goto('/#/accounts')
  await page.getByRole('button', { name: '核对净值来源', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '核对净值来源' })
  const retry = dialog.getByRole('button', { name: '重新读取确认记录', exact: true })
  await expect(retry).toBeVisible()
  await page.evaluate(() => { (window as unknown as { journalReadable: boolean }).journalReadable = true })
  await retry.focus(); await page.keyboard.press('Enter')
  await expect(dialog.getByRole('button', { name: '重试同一确认', exact: true })).toBeEnabled()
  await expect.poll(() => dialog.evaluate(element => {
    const active = document.activeElement
    return active?.textContent?.trim() === '重新读取确认记录' || active === element.querySelector('[aria-label="净值来源核对内容"]')
  })).toBe(true)
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(original)
  expect(audit.requests.filter(request => request.endsWith('/decisions'))).toEqual([])
  expect(audit.errors).toEqual([])
})
