import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'
import { THEME_IDS } from '../src/design-system/themes/contract'

test.use({ serviceWorkers: 'block' })
const active = { id: 'reminder-theme', name: '主题验收提醒', loan_type: 'mortgage', payment_day: 18, advance_days: 3,
  amount: 100, principal: 2000, current_balance: 1200, total_paid: 800, interest_paid: 10,
  color: '#34C759', remark: '', evidence: '', is_enabled: true, created_at: '2026-10-01T04:00:00Z' }

async function fixture(page: Page) {
  const errors = await financeFixture(page, 'top', { contextRoutes: true })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.context().route('**/api/v1/reminders', route => route.request().method() === 'GET'
    ? route.fulfill({ json: { code: 0, data: [active, { ...active, id: 'paused', name: '暂停的长期提醒', is_enabled: false },
      { ...active, id: 'paid', name: '已还清的提醒', current_balance: 0, total_paid: 2000, paid_off_at: '2026-10-20' }] } })
    : route.fallback())
  return errors
}

async function preview(page: Page, theme: string, scheme: string) {
  await page.evaluate(({ theme, scheme }) => { const root = document.documentElement
    root.dataset.ledgerTheme = theme; root.dataset.ledgerScheme = scheme
    root.classList.toggle('dark', scheme === 'dark'); root.style.colorScheme = scheme
  }, { theme, scheme })
}

async function contrast(target: Locator) {
  return target.evaluate(element => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (color: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data] }
    const over = (a: number[], b: number[]) => b.map((v, i) => a[i]! * a[3]! / 255 + v * (1 - a[3]! / 255))
    const lum = (c: number[]) => c.map(v => v / 255 <= .04045 ? v / 255 / 12.92 : ((v / 255 + .055) ** 2.4) / 1.055 ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i]!, 0)
    const layers: number[][] = []
    for (let node: Element | null = element; node; node = node.parentElement) layers.unshift(rgba(getComputedStyle(node).backgroundColor))
    const bg = layers.reduce((b, a) => over(a, b), [255, 255, 255])
    const a = lum(over(rgba(getComputedStyle(element).color), bg)), b = lum(bg)
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
  })
}

for (const width of [320, 390, 768, 1440]) test(`提醒四主题明暗状态、表单与原色保全 ${width}`, async ({ page }, info) => {
  const errors = await fixture(page)
  await page.setViewportSize({ width, height: 900 })
  await page.goto('/#/reminders?view=reminders')
  await page.getByRole('button', { name: '编辑提醒 主题验收提醒', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '编辑提醒', exact: true })
  const name = editor.getByRole('textbox', { name: '提醒名称', exact: true })
  await name.fill('未保存的提醒草稿')
  const preferences = await page.evaluate(() => ({ ...localStorage }))
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    expect(await contrast(editor.getByRole('button', { name: '保存', exact: true })), `${theme}/${scheme}/保存`).toBeGreaterThanOrEqual(4.5)
    await expect(name).toHaveValue('未保存的提醒草稿')
    await expect(name).toBeFocused()
    expect(await editor.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: '编辑提醒 主题验收提醒', exact: true })).toBeFocused()
  await page.getByRole('button', { name: '+ 记录还款', exact: true }).click()
  const payment = page.getByRole('dialog', { name: '记录还款', exact: true })
  const footer = payment.locator('.finance-dialog-footer')
  expect(await footer.evaluate(el => {
    const buttons = [...el.querySelectorAll('button')]
    const style = getComputedStyle(el)
    return el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      - parseFloat(style.columnGap) - buttons.reduce((sum, button) => sum + button.getBoundingClientRect().width, 0)
  }), '付款底部操作填满可用宽度，不被公共 flex:none 收窄').toBeLessThanOrEqual(1)
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    expect(await contrast(payment.getByRole('button', { name: '确认还款', exact: true })), `${theme}/${scheme}/还款`).toBeGreaterThanOrEqual(4.5)
    expect(await payment.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    if (width === 320 || width === 1440) await page.screenshot({ path: info.outputPath(`reminder-payment-${theme}-${scheme}.png`), animations: 'disabled' })
  }
  await page.keyboard.press('Escape')
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    for (const text of ['暂停的长期提醒', '已还清的提醒']) expect(await contrast(page.getByText(text, { exact: true })), `${theme}/${scheme}/${text}`).toBeGreaterThanOrEqual(4.5)
    expect(await page.getByRole('main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    const icon = page.locator('.reminder-icon').first()
    expect(await icon.evaluate(el => (el as HTMLElement).style.getPropertyValue('--reminder-raw'))).toBe('#34C759')
    if (theme !== 'classic') expect(await icon.evaluate(el => getComputedStyle(el).color)).not.toBe('rgb(52, 199, 89)')
  }
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(preferences)
  expect(errors).toEqual([])
})

test('提醒加载失败键盘重试恢复焦点', async ({ page }) => {
  const errors = await fixture(page)
  let fail = true
  await page.context().route('**/api/v1/reminders', route => route.fulfill(fail
    ? { status: 503, json: { code: 500, message: '提醒暂不可用' } }
    : { json: { code: 0, data: [] } }))
  await page.goto('/#/reminders?view=reminders')
  const retry = page.getByRole('alert').getByRole('button', { name: '重新加载', exact: true })
  await expect(retry).toBeVisible()
  await page.getByRole('button', { name: '还款提醒', exact: true }).focus()
  const tab = process.platform === 'darwin' && page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab'
  await page.keyboard.press(tab)
  await expect(retry).toBeFocused()
  fail = false; await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: '还款提醒内容', exact: true })).toBeFocused()
  await expect(page.getByText('暂无还款提醒', { exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

for (const failed of [true, false]) test(`提醒重试期间点击标题后不抢焦点 ${failed ? 'failure' : 'success'}`, async ({ page }) => {
  const errors = await fixture(page)
  let reads = 0, release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.context().route('**/api/v1/reminders', async route => {
    reads++
    if (reads > 1) await pending
    await route.fulfill(reads === 1 || failed ? { status: 503, json: { code: 500, message: '读取暂不可用' } } : { json: { code: 0, data: [] } })
  })
  await page.goto('/#/reminders?view=reminders')
  const retry = page.getByRole('alert').getByRole('button', { name: '重新加载', exact: true })
  await retry.focus(); await retry.press('Enter')
  // A retry without cached data transitions back to the loading surface.
  await expect(page.getByRole('status').filter({ hasText: '正在加载提醒' })).toBeVisible()
  await expect(retry).toHaveCount(0)
  await page.getByRole('heading', { name: '负债管理', exact: true }).click()
  const focus = await page.evaluate(() => document.activeElement?.tagName)
  release()
  if (failed) await expect(page.getByRole('alert').getByRole('button', { name: '重新加载', exact: true })).toBeEnabled()
  else await expect(page.getByText('暂无还款提醒', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe(focus)
  expect(reads).toBe(2); expect(errors).toEqual([])
})

test('暂停提醒提交期间阻止重复操作，失败持续可见且可重试', async ({ page }) => {
  const errors = await fixture(page)
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  let writes = 0
  await page.context().route('**/api/v1/reminders/reminder-theme/toggle', async route => {
    writes++; await pending; await route.fulfill({ status: 503, json: { code: 500, message: '暂时无法暂停' } })
  })
  await page.goto('/#/reminders?view=reminders')
  const toggle = page.getByRole('button', { name: '暂停提醒 主题验收提醒', exact: true })
  try { await toggle.click(); await expect(toggle).toBeDisabled(); await expect.poll(() => writes).toBe(1) } finally { release() }
  await expect(page.getByRole('region', { name: '还款提醒内容', exact: true }).getByRole('alert')).toContainText('暂时无法暂停')
  await expect(toggle).toBeEnabled()
  expect(errors).toEqual([])
})

test('提醒保存及删除失败在原弹窗显示，输入和原记录保留', async ({ page }) => {
  const errors = await fixture(page)
  await page.context().route('**/api/v1/reminders/reminder-theme', route => route.fulfill({ status: 503, json: { code: 500, message: '操作暂不可用，请重试' } }))
  await page.goto('/#/reminders?view=reminders')
  await page.getByRole('button', { name: '编辑提醒 主题验收提醒', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '编辑提醒', exact: true })
  await dialog.getByRole('textbox', { name: '提醒名称', exact: true }).fill('保留输入')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('操作暂不可用')
  await expect(dialog.getByRole('textbox', { name: '提醒名称', exact: true })).toHaveValue('保留输入')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '删除提醒 主题验收提醒', exact: true }).click()
  const removal = page.getByRole('dialog', { name: '确认删除', exact: true })
  await removal.getByRole('button', { name: '确认删除', exact: true }).click()
  await expect(removal.getByRole('alert')).toContainText('操作暂不可用')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: '编辑提醒 主题验收提醒', exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

test('320px 长提醒名称和金额在200%文字下完整可读，操作不挤压名称', async ({ page }) => {
  const errors = await fixture(page)
  const name = '房贷长期还款提醒Mortgage'.repeat(8)
  await page.context().route('**/api/v1/reminders', route => route.fulfill({ json: { code: 0, data: [
    { ...active, name, current_balance: 123456789012.34, amount: 123456789.01 },
    { ...active, id: 'paused-long', name: `${name}暂停`, is_enabled: false },
    { ...active, id: 'paid-long', name: `${name}还清`, paid_off_at: '2026-11-01', total_paid: 123456789012.34 },
  ] } }))
  await page.setViewportSize({ width: 320, height: 900 })
  await page.goto('/#/reminders?view=reminders')
  await expect(page.getByText(name, { exact: true })).toBeVisible()
  // Stress text scaling, not a claim of browser-level zoom acceptance.
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>('.reminder-content *')) {
      if ([...el.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())) {
        el.style.fontSize = `${parseFloat(getComputedStyle(el).fontSize) * 2}px`
        el.style.lineHeight = '1.5'
      }
    }
  })
  for (const card of await page.locator('.reminder-card').all()) {
    expect(await card.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    const title = card.locator('.font-semibold, .font-medium.text-sm').first()
    expect(await title.evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(170)
    expect(await title.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  expect(await page.getByRole('main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  expect(errors).toEqual([])
})
