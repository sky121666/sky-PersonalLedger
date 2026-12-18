import { expect, test, type Locator, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
import { openHomeCanvas } from './homeCanvas'
import { createDefaultHomeLayout, type HomeLayout } from '../src/app/workspace/home/model'
import { createAccountWidget } from '../src/app/workspace/home/preferences'

const homeKey = 'personal-ledger:workspace:%2Fapi%2Fv1:928:home'
const savedHome = (page: Page) => page.evaluate(key => localStorage.getItem(key), homeKey)
const editor = (page: Page) => page.getByRole('dialog', { name: '首页卡片', exact: true })
async function seedHome(page: Page, value: HomeLayout) {
  await page.addInitScript(({ key, value }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ version: 1, revision: 'existing-home', value }))
  }, { key: homeKey, value })
}
async function canvasFromEditor(dialog: Locator) {
  await dialog.getByRole('button', { name: '调整大小与布局', exact: true }).click()
}
async function openEditor(page: Page) {
  await page.getByRole('button', { name: '首页卡片', exact: true }).click()
  await expect(editor(page)).toBeVisible()
  await page.clock.runFor(300)
  await expect(page.locator('.finance-layer')).toHaveCSS('opacity', '1')
  return editor(page)
}

test('failed home save retains the working draft for retry', async ({ page }) => {
  const errors = await financeFixture(page)
  await page.goto('/#/')
  const dialog = await openEditor(page)
  await dialog.getByRole('button', { name: '移除本月预算', exact: true }).click()
  await page.evaluate(key => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (name, value) {
      if (name === key) {
        Storage.prototype.setItem = original
        throw new DOMException('Fixture quota', 'QuotaExceededError')
      }
      return original.call(this, name, value)
    }
  }, homeKey)
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('布局保存失败，草稿已保留')
  await expect(dialog.getByRole('button', { name: '移除本月预算', exact: true })).toHaveCount(0)
  expect(await savedHome(page)).toBeNull()
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await page.reload()
  await openEditor(page)
  await expect(dialog.getByRole('button', { name: '移除本月预算', exact: true })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('accounts support multiple bindings, restoration, rebind and recoverable loading', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 })
  const errors = await financeFixture(page)
  const previousLayout = createDefaultHomeLayout()
  const previousAccount = createAccountWidget('bank')
  previousAccount.sizes = { desktop: 'medium', mobile: 'medium' }
  previousLayout.widgets.push(previousAccount)
  previousLayout.orders.desktop.push(previousAccount.id)
  previousLayout.orders.mobile.push(previousAccount.id)
  await seedHome(page, previousLayout)
  const account = { id: 'bank', name: '日常银行卡', type: 'bank_card', icon: '', color: '#007aff', current_balance: 8800, initial_balance: 8800, total_paid: 0, sort_order: 0, is_archived: false, debt_tracking_mode: 'legacy' }
  let failed = true
  await page.route(/\/api\/v1\/accounts(?:\?|$)/, route => failed
    ? route.fulfill({ status: 503, json: { code: 500, message: 'Synthetic accounts outage' } })
    : route.fulfill({ json: { code: 0, data: { list: [account, { ...account, id: 'card', name: '家庭信用卡' }, { ...account, id: 'spare', name: '备用现金' }, { ...account, id: 'archived', name: '已归档账户', is_archived: true }], total_assets: 8800, total_liabilities: 0, net_assets: 8800 } } }))
  await page.goto('/#/')
  const previousSaved = await savedHome(page)
  const dialog = await openEditor(page)
  await dialog.getByRole('button', { name: '添加指定账户', exact: true }).click()
  const add = dialog.getByRole('region', { name: '添加指定账户', exact: true })
  await expect(add.getByRole('button', { name: '组件关联账户', exact: true })).toBeDisabled()
  failed = false
  await dialog.getByRole('button', { name: '重试加载账户', exact: true }).click()
  await expect(add.getByRole('button', { name: '组件关联账户', exact: true })).toBeEnabled()
  await add.getByRole('button', { name: '组件关联账户', exact: true }).click()
  await expect(add.getByRole('option', { name: /已归档账户/ })).toHaveCount(0)
  await expect(add.getByRole('option', { name: /日常银行卡/ })).toHaveCount(0)
  await add.getByRole('option', { name: /家庭信用卡/ }).click()
  const bank = dialog.locator('[data-display-id="account-bank"]')
  await bank.getByRole('button', { name: '移除指定账户 · 日常银行卡', exact: true }).click()
  await dialog.getByRole('button', { name: '添加指定账户', exact: true }).click()
  await add.getByRole('button', { name: '组件关联账户', exact: true }).click()
  await expect(add.getByRole('option', { name: /家庭信用卡/ })).toHaveCount(0)
  await add.getByRole('option', { name: /日常银行卡/ }).click()
  await expect(page.locator('[data-widget-id="account-bank"]')).toHaveAttribute('data-widget-size', 'medium')
  await bank.getByRole('button', { name: '更换指定账户 · 日常银行卡关联账户', exact: true }).click()
  await add.getByRole('button', { name: '组件关联账户', exact: true }).click()
  await expect(add.getByRole('option', { name: /家庭信用卡/ })).toHaveCount(0)
  await add.getByRole('option', { name: /备用现金/ }).click()
  const spare = dialog.locator('[data-display-id="account-spare"]')
  await expect(page.locator('[data-widget-id="account-spare"]')).toHaveAttribute('data-widget-size', 'medium')
  await spare.getByRole('button', { name: '更换指定账户 · 备用现金关联账户', exact: true }).click()
  await add.getByRole('button', { name: '组件关联账户', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await expect(add).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(add).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect(await savedHome(page)).toBe(previousSaved)
  await openEditor(page)
  await expect(dialog.locator('[data-display-id^="account-"]')).toHaveCount(1)
  await bank.getByRole('button', { name: '更换指定账户 · 日常银行卡关联账户', exact: true }).click()
  await add.getByRole('button', { name: '组件关联账户', exact: true }).click()
  await add.getByRole('combobox', { name: '搜索账户', exact: true }).fill('日常银行卡')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await bank.getByRole('button', { name: '更换指定账户 · 日常银行卡关联账户', exact: true }).click()
  await add.getByRole('button', { name: '组件关联账户', exact: true }).click()
  await add.getByRole('combobox', { name: '搜索账户', exact: true }).press('Tab')
  await expect(dialog.getByRole('button', { name: '完成', exact: true })).toBeFocused()
  await expect(add.getByRole('listbox')).toHaveCount(0)
  await dialog.getByRole('button', { name: '取消选择账户', exact: true }).click()
  await canvasFromEditor(dialog)
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: '返回首页卡片', exact: true }).click()
  await expect(bank.getByRole('button', { name: '更换指定账户 · 日常银行卡关联账户', exact: true })).toBeVisible()
  expect(await savedHome(page)).toBe(previousSaved)
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await page.reload()
  await openEditor(page)
  await expect(bank.getByRole('button', { name: '更换指定账户 · 日常银行卡关联账户', exact: true })).toBeVisible()
  const saved = JSON.parse((await savedHome(page))!).value
  expect(saved.widgets.filter((widget: { kind: string }) => widget.kind === 'account')).toEqual([
    { id: 'account-bank', kind: 'account', config: { accountId: 'bank' }, sizes: { desktop: 'medium', mobile: 'medium' } },
  ])
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  expect(errors).toEqual([])
})

test('canvas and gallery remain optional and share the display draft', async ({ page }) => {
  const errors = await financeFixture(page)
  await page.goto('/#/')
  await openHomeCanvas(page)
  await page.getByRole('button', { name: '添加小组件', exact: true }).click()
  const gallery = page.getByRole('dialog', { name: '组件画廊', exact: true })
  await gallery.getByRole('button', { name: '预览家庭支出', exact: true }).click()
  await gallery.getByRole('button', { name: '添加到首页', exact: true }).click()
  await gallery.getByRole('button', { name: '关闭组件画廊', exact: true }).click()
  await expect(gallery).toHaveCount(0)
  await page.getByRole('button', { name: '返回首页卡片', exact: true }).click()
  const dialog = editor(page)
  await expect(dialog.getByRole('button', { name: '移除家庭支出', exact: true })).toBeVisible()
  expect(await savedHome(page)).toBeNull()
  await canvasFromEditor(dialog)
  await page.getByRole('button', { name: '取消编辑', exact: true }).click()
  await openEditor(page)
  await expect(dialog.getByRole('button', { name: '移除家庭支出', exact: true })).toHaveCount(0)
  expect(errors).toEqual([])
})

test('corrupt home recovery is an explicit draft action and future versions remain protected', async ({ page }) => {
  const errors = await financeFixture(page)
  await page.addInitScript(key => localStorage.setItem(key, '{broken'), homeKey)
  await page.goto('/#/')
  const dialog = await openEditor(page)
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('首页布局已损坏')
  expect(await savedHome(page)).toBe('{broken')
  await dialog.getByText('更多', { exact: true }).click()
  await dialog.getByRole('button', { name: '恢复桌面与手机默认布局', exact: true }).click()
  expect(await savedHome(page)).toBe('{broken')
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  const future = '{"version":99,"revision":"future","value":{}}'
  await page.evaluate(({ key, value }) => localStorage.setItem(key, value), { key: homeKey, value: future })
  await openEditor(page)
  await dialog.getByText('更多', { exact: true }).click()
  await dialog.getByRole('button', { name: '恢复桌面与手机默认布局', exact: true }).click()
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('更高版本')
  expect(await savedHome(page)).toBe(future)
  expect(errors).toEqual([])
})

for (const width of [320, 390, 768, 1440]) {
  test(`home display cancels without persistence and saves only on request at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = await financeFixture(page)
    const previousLayout = createDefaultHomeLayout()
    previousLayout.widgets.find(widget => widget.id === 'budget')!.sizes[width < 768 ? 'mobile' : 'desktop'] = 'large'
    await seedHome(page, previousLayout)
    await page.goto('/#/')
    const before = await savedHome(page)
    const dialog = await openEditor(page)
    await expect(page.getByRole('dialog', { name: '组件画廊' })).toHaveCount(0)
    await dialog.getByRole('button', { name: '移除本月预算', exact: true }).click()
    expect(await savedHome(page)).toBe(before)
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(page.getByRole('button', { name: '首页卡片', exact: true })).toBeFocused()
    await openEditor(page)
    await expect(dialog.getByRole('button', { name: '移除本月预算', exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: '移除本月预算', exact: true }).click()
    await page.keyboard.press('Escape')
    expect(await savedHome(page)).toBe(before)
    await openEditor(page)
    await dialog.getByRole('button', { name: '排列本月预算', exact: true }).press('ArrowDown')
    await dialog.getByRole('button', { name: '移除本月预算', exact: true }).click()
    await dialog.getByRole('button', { name: '添加本月预算', exact: true }).click()
    await expect(page.locator('[data-widget-id="budget"]')).toHaveAttribute('data-widget-size', 'large')
    await dialog.getByRole('button', { name: '完成', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const saved = JSON.parse((await savedHome(page))!).value
    expect(saved.widgets.find((widget: { id: string }) => widget.id === 'budget').sizes).toEqual(width < 768
      ? { desktop: 'small', mobile: 'large' } : { desktop: 'large', mobile: 'small' })
    expect(saved.orders.desktop).toEqual(['monthly-flow', 'spending', 'transactions', 'net-assets', 'accounts', 'reminders', 'budget'])
    expect(saved.orders.mobile).toEqual(saved.orders.desktop)
    await page.reload()
    await openEditor(page)
    await expect(page.locator('[data-widget-id="budget"]')).toHaveAttribute('data-widget-size', 'large')
    await page.screenshot({ path: info.outputPath(`home-display-${width}.png`) })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(errors).toEqual([])
  })
}

for (const path of ['route return', 'restore and undo'] as const) {
  test(`a removed card retains its size when appended again after ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 })
    const errors = await financeFixture(page)
    const previousLayout = createDefaultHomeLayout()
    previousLayout.widgets.find(widget => widget.id === 'budget')!.sizes.mobile = 'large'
    await seedHome(page, previousLayout)
    await page.goto('/#/')
    const before = await savedHome(page)
    const dialog = await openEditor(page)
    await dialog.getByRole('button', { name: '排列本月预算', exact: true }).press('ArrowDown')
    await dialog.getByRole('button', { name: '移除本月预算', exact: true }).click()
    if (path === 'route return') {
      await canvasFromEditor(dialog)
      await page.getByRole('button', { name: '更多导航', exact: true }).click()
      await page.getByRole('region', { name: '更多功能', exact: true }).getByRole('link', { name: '账户', exact: true }).click()
      await expect(page).toHaveURL(/#\/accounts(?:\?|$)/)
      await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '首页', exact: true }).click()
      await page.getByRole('button', { name: '返回首页卡片', exact: true }).click()
    } else {
      await dialog.getByText('更多', { exact: true }).click()
      await dialog.getByRole('button', { name: '恢复桌面与手机默认布局', exact: true }).click()
      await dialog.getByRole('button', { name: '撤销', exact: true }).click()
    }
    await dialog.getByRole('button', { name: '添加本月预算', exact: true }).click()
    await expect(page.locator('[data-widget-id="budget"]')).toHaveAttribute('data-widget-size', 'large')
    expect(await savedHome(page)).toBe(before)
    await dialog.getByRole('button', { name: '完成', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const saved = JSON.parse((await savedHome(page))!).value
    expect(saved.orders.mobile).toEqual(['monthly-flow', 'spending', 'transactions', 'net-assets', 'accounts', 'reminders', 'budget'])
    expect(saved.orders.desktop).toEqual(saved.orders.mobile)
    expect(saved.widgets.find((widget: { id: string }) => widget.id === 'budget').sizes).toEqual({ desktop: 'small', mobile: 'large' })
    expect(errors).toEqual([])
  })
}

test('restoring from the gallery honors the chosen size on the current device', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await financeFixture(page)
  const previousLayout = createDefaultHomeLayout()
  previousLayout.widgets.find(widget => widget.id === 'budget')!.sizes.mobile = 'large'
  await seedHome(page, previousLayout)
  await page.goto('/#/')
  const dialog = await openEditor(page)
  await dialog.getByRole('button', { name: '移除本月预算', exact: true }).click()
  await canvasFromEditor(dialog)
  await page.getByRole('button', { name: '添加小组件', exact: true }).click()
  const gallery = page.getByRole('dialog', { name: '组件画廊', exact: true })
  await gallery.getByRole('button', { name: '预览本月预算', exact: true }).click()
  await gallery.getByRole('button', { name: '中', exact: true }).click()
  await gallery.getByRole('button', { name: '添加到首页', exact: true }).click()
  await gallery.getByRole('button', { name: '关闭组件画廊', exact: true }).click()
  await expect(page.locator('[data-widget-id="budget"]')).toHaveAttribute('data-widget-size', 'medium')
  await page.getByRole('button', { name: '完成编辑', exact: true }).click()
  await expect(page.getByRole('button', { name: '首页卡片', exact: true })).toBeVisible()
  const saved = JSON.parse((await savedHome(page))!).value
  expect(saved.widgets.find((widget: { id: string }) => widget.id === 'budget').sizes).toEqual({ desktop: 'small', mobile: 'medium' })
})

for (const width of [390, 1440]) {
  test(`the home display editor remains readable and usable in dark mode at ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    const errors = await financeFixture(page)
    await page.goto('/#/')
    const dialog = await openEditor(page)
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    const contrast = await dialog.locator('.home-display-hint').evaluate(element => {
      const values = (color: string) => color.match(/[\d.]+/g)!.slice(0, 3).map(Number)
      const luminance = (color: number[]) => color.map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
        .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index]!, 0)
      const ink = luminance(values(getComputedStyle(element).color))
      const surface = luminance(values(getComputedStyle(element.closest('[role="dialog"]')!).backgroundColor))
      return { surface, ratio: (Math.max(ink, surface) + .05) / (Math.min(ink, surface) + .05) }
    })
    expect(contrast.surface).toBeLessThan(.1)
    expect(contrast.ratio).toBeGreaterThanOrEqual(4.5)
    const handle = dialog.getByRole('button', { name: '排列本月预算', exact: true })
    const remove = dialog.getByRole('button', { name: '移除本月预算', exact: true })
    expect((await handle.boundingBox())!.height + 1e-4).toBeGreaterThanOrEqual(44)
    expect((await remove.boundingBox())!.height + 1e-4).toBeGreaterThanOrEqual(44)
    await handle.press('ArrowDown')
    await expect(handle).toBeFocused()
    await page.screenshot({ path: info.outputPath(`home-display-dark-${width}.png`) })
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    expect(await savedHome(page)).toBeNull()
    expect(errors).toEqual([])
  })
}
