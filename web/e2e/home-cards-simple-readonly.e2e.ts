import { expect, test, type Locator, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
import { createDefaultHomeLayout } from '../src/app/workspace/home/model'
import { createAccountWidget } from '../src/app/workspace/home/preferences'

const homeKey = 'personal-ledger:workspace:%2Fapi%2Fv1:928:home'
const storedHome = (page: Page) => page.evaluate(key => localStorage.getItem(key), homeKey)
const editor = (page: Page) => page.getByRole('dialog', { name: '首页卡片', exact: true })
const rows = (page: Page) => editor(page).locator('[data-display-id]')
async function pointerInput(page: Page, touch: boolean) {
  const session = touch ? await page.context().newCDPSession(page) : null
  if (session) await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
  return {
    async start(x: number, y: number) {
      if (session) await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] })
      else { await page.mouse.move(x, y); await page.mouse.down() }
    },
    async move(x: number, y: number) {
      if (session) await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y, id: 1 }] })
      else await page.mouse.move(x, y, { steps: 6 })
      await page.clock.runFor(32)
    },
    async end() {
      if (session) await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      else await page.mouse.up()
    },
    async cancel(handle: Locator) {
      if (session) await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
      else {
        await handle.dispatchEvent('pointercancel')
        await page.mouse.up()
      }
    },
    async close() { await session?.detach() },
  }
}
async function center(locator: Locator) {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }
}

async function openEditor(page: Page) {
  await page.getByRole('button', { name: '首页卡片', exact: true }).click()
  await expect(editor(page)).toBeVisible()
  await page.clock.runFor(300)
  return editor(page)
}

for (const width of [390, 834, 1440]) for (const scheme of ['light', 'dark'] as const) {
  test(`simple home cards add, remove and reorder at ${width} ${scheme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    const errors = await financeFixture(page)
    await page.goto('/#/')
    const dialog = await openEditor(page)
    await expect(dialog.getByRole('combobox', { name: /尺寸/ })).toHaveCount(0)
    await dialog.getByRole('button', { name: '添加家庭支出', exact: true }).click()
    await expect(rows(page).last()).toHaveAttribute('data-display-id', 'family')
    await expect(dialog.getByRole('button', { name: '添加家庭支出', exact: true })).toHaveCount(0)
    await dialog.getByRole('button', { name: '移除本月预算', exact: true }).click()
    await expect(page.locator('[data-widget-id="budget"]')).toHaveCount(0)
    await dialog.getByRole('button', { name: '添加本月预算', exact: true }).click()
    await expect(rows(page).last()).toHaveAttribute('data-display-id', 'budget')
    await dialog.getByRole('button', { name: '排列本月预算', exact: true }).press('Home')
    await expect(rows(page).first()).toHaveAttribute('data-display-id', 'budget')
    await expect(dialog.getByRole('button', { name: '排列本月预算', exact: true })).toBeFocused()
    expect(await storedHome(page)).toBeNull()
    await dialog.getByRole('button', { name: '完成', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const saved = JSON.parse((await storedHome(page))!).value
    expect(saved.orders.desktop).toEqual(['budget', 'monthly-flow', 'spending', 'transactions', 'net-assets', 'accounts', 'reminders', 'family'])
    expect(saved.orders.mobile).toEqual(saved.orders.desktop)
    expect(saved.widgets.find((widget: { id: string }) => widget.id === 'budget').sizes).toEqual({ desktop: 'small', mobile: 'small' })
    await page.reload()
    await openEditor(page)
    await expect(rows(page).first()).toHaveAttribute('data-display-id', 'budget')
    await page.screenshot({ path: info.outputPath(`home-cards-${width}-${scheme}.png`) })
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    const footer = dialog.getByRole('button', { name: '完成', exact: true })
    const footerBounds = await footer.boundingBox()
    expect(footerBounds!.y + footerBounds!.height).toBeLessThanOrEqual(900)
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    expect(errors).toEqual([])
  })
}

test('cancel discards changes and tap sorting provides a non-drag alternative', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const errors = await financeFixture(page)
  await page.goto('/#/')
  const dialog = await openEditor(page)
  await dialog.getByRole('button', { name: '排列本月预算', exact: true }).click()
  await dialog.getByRole('button', { name: '上移本月预算', exact: true }).click()
  await expect(rows(page).first()).toHaveAttribute('data-display-id', 'budget')
  await dialog.getByRole('button', { name: '移除账户净值', exact: true }).click()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  expect(await storedHome(page)).toBeNull()
  await expect(page.getByRole('button', { name: '首页卡片', exact: true })).toBeFocused()
  await openEditor(page)
  await expect(rows(page).first()).toHaveAttribute('data-display-id', 'monthly-flow')
  await expect(rows(page).nth(1)).toHaveAttribute('data-display-id', 'budget')
  expect(errors).toEqual([])
})

test('account selection closes one layer at a time and returns focus without discarding the draft', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const errors = await financeFixture(page)
  await page.goto('/#/')
  const dialog = await openEditor(page)
  await dialog.getByRole('button', { name: '添加家庭支出', exact: true }).click()
  const addAccount = dialog.getByRole('button', { name: '添加指定账户', exact: true })
  await addAccount.click()
  const section = dialog.getByRole('region', { name: '添加指定账户', exact: true })
  const trigger = section.getByRole('button', { name: '组件关联账户', exact: true })
  await trigger.click()
  await expect(section.getByRole('listbox')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(section).toBeVisible()
  await expect(section.getByRole('listbox')).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(section).toHaveCount(0)
  await expect(addAccount).toBeFocused()
  await expect(rows(page).last()).toHaveAttribute('data-display-id', 'family')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: '首页卡片', exact: true })).toBeFocused()
  expect(await storedHome(page)).toBeNull()
  expect(errors).toEqual([])
})

test('removing an account during rebinding closes its stale selector and preserves the remaining draft', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const errors = await financeFixture(page)
  const layout = createDefaultHomeLayout()
  const account = createAccountWidget('bank')
  layout.widgets.push(account)
  layout.orders.desktop.push(account.id)
  layout.orders.mobile.push(account.id)
  await page.addInitScript(({ key, value }) => {
    localStorage.setItem(key, JSON.stringify({ version: 1, revision: 'account-home-fixture', value }))
  }, { key: homeKey, value: layout })
  await page.goto('/#/')
  const dialog = await openEditor(page)
  await dialog.getByRole('button', { name: '更换指定账户 · 日常银行卡关联账户', exact: true }).click()
  await expect(dialog.getByRole('region', { name: '添加指定账户', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: '移除指定账户 · 日常银行卡', exact: true }).click()
  await expect(dialog.locator('[data-display-id="account-bank"]')).toHaveCount(0)
  await expect(dialog.getByRole('region', { name: '添加指定账户', exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: '添加家庭支出', exact: true }).click()
  await expect(rows(page).last()).toHaveAttribute('data-display-id', 'family')
  expect(errors).toEqual([])
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  expect(JSON.parse((await storedHome(page))!).value).toEqual(layout)
})

test('a removed unavailable account can be added back with its original binding and sizes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const errors = await financeFixture(page)
  const layout = createDefaultHomeLayout()
  const account = createAccountWidget('missing-bank')
  account.sizes.desktop = 'medium'
  layout.widgets.push(account)
  layout.orders.desktop.push(account.id)
  layout.orders.mobile.push(account.id)
  await page.addInitScript(({ key, value }) => {
    localStorage.setItem(key, JSON.stringify({ version: 1, revision: 'unavailable-home-fixture', value }))
  }, { key: homeKey, value: layout })
  await page.goto('/#/')
  const dialog = await openEditor(page)
  await dialog.getByRole('button', { name: '移除指定账户 · 账户不可用', exact: true }).click()
  await dialog.getByRole('button', { name: '添加指定账户 · 账户不可用', exact: true }).click()
  await expect(rows(page).last()).toHaveAttribute('data-display-id', 'account-missing-bank')
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  expect(JSON.parse((await storedHome(page))!).value.widgets.find((widget: { id: string }) => widget.id === account.id)).toEqual(account)
  expect(errors).toEqual([])
})

test('completing without changes preserves an existing layout with different device orders and sizes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const errors = await financeFixture(page)
  // Genuine historical six-card layout: no spending widget, arbitrary per-device order.
  const layout = createDefaultHomeLayout()
  layout.widgets = layout.widgets.filter(widget => widget.id !== 'spending')
  layout.orders.desktop = ['net-assets', 'accounts', 'monthly-flow', 'budget', 'reminders', 'transactions']
  layout.orders.mobile = ['budget', 'transactions', 'net-assets', 'accounts', 'monthly-flow', 'reminders']
  layout.widgets.find(widget => widget.id === 'budget')!.sizes = { desktop: 'large', mobile: 'medium' }
  await page.addInitScript(({ key, value }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ version: 1, revision: 'previous-layout', value }))
  }, { key: homeKey, value: layout })
  await page.goto('/#/')
  const dialog = await openEditor(page)
  await expect(rows(page).first()).toHaveAttribute('data-display-id', 'budget')
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  expect(JSON.parse((await storedHome(page))!).value).toEqual(layout)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)
  await expect(rows(page).first()).toHaveAttribute('data-display-id', 'net-assets')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  expect(JSON.parse((await storedHome(page))!).value).toEqual(layout)
  expect(errors).toEqual([])
})

for (const width of [500, 767]) {
  test(`phone cards stay in one reading column at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const errors = await financeFixture(page)
    await page.goto('/#/')
    const budget = page.locator('[data-widget-id="budget"]')
    const reminder = page.locator('[data-widget-id="reminders"]')
    await expect(budget).toBeVisible()
    await expect.poll(async () => {
      const first = await budget.boundingBox()
      const next = await reminder.boundingBox()
      return first !== null && next !== null && next.y >= first.y + first.height && Math.abs(first.width - next.width) < 1
    }).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(errors).toEqual([])
  })
}

for (const width of [390, 1440]) {
  test(`dragging after tap sorting uses the visible row geometry at ${width}px`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const errors = await financeFixture(page)
    await page.goto('/#/')
    const dialog = await openEditor(page)
    const handle = dialog.getByRole('button', { name: '排列本月预算', exact: true })
    await handle.click()
    await expect(dialog.getByRole('button', { name: '下移本月预算', exact: true })).toBeVisible()
    const source = await center(handle)
    const input = await pointerInput(page, width === 390 && browserName === 'chromium')
    try {
      await input.start(source.x, source.y)
      await page.clock.runFor(32)
      const target = await center(dialog.locator('[data-display-id="reminders"]'))
      await input.move(source.x, target.y)
      await input.end()
      await expect(rows(page).nth(6)).toHaveAttribute('data-display-id', 'budget')
      await expect(handle).toBeFocused()
      expect(await storedHome(page)).toBeNull()
      expect(errors).toEqual([])
    } finally { await input.close() }
  })

  test(`pointer sorting changes reading order and preserves draft until completion at ${width}px`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const errors = await financeFixture(page)
    await page.goto('/#/')
    const dialog = await openEditor(page)
    const handle = dialog.getByRole('button', { name: '排列本月预算', exact: true })
    await handle.scrollIntoViewIfNeeded()
    const source = await center(handle)
    const target = await center(dialog.locator('[data-display-id="monthly-flow"]'))
    const input = await pointerInput(page, width === 390 && browserName === 'chromium')
    try {
      await input.start(source.x, source.y)
      await input.move(source.x, target.y)
      await expect(dialog.locator('[data-display-id="budget"]')).toHaveClass(/is-dragging/)
      await expect(dialog.locator('[data-display-id="monthly-flow"]')).toHaveClass(/is-target/)
      await input.end()
      await expect(rows(page).first()).toHaveAttribute('data-display-id', 'budget')
      await expect(handle).toBeFocused()
      await expect(dialog.getByRole('group', { name: '调整本月预算位置', exact: true })).toHaveCount(0)
      expect(await storedHome(page)).toBeNull()
      await dialog.getByRole('button', { name: '完成', exact: true }).click()
      await expect(dialog).toBeHidden()
      const saved = JSON.parse((await storedHome(page))!).value
      expect(saved.orders.desktop).toEqual(['budget', 'monthly-flow', 'spending', 'transactions', 'net-assets', 'accounts', 'reminders'])
      expect(saved.orders.mobile).toEqual(saved.orders.desktop)
      await page.reload()
      await openEditor(page)
      await expect(rows(page).first()).toHaveAttribute('data-display-id', 'budget')
      expect(errors).toEqual([])
    } finally { await input.close() }
  })

  test(`dropping onto the footer or cancelling a drag leaves long list order intact at ${width}px`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const errors = await financeFixture(page)
    const longLayout = createDefaultHomeLayout()
    for (let index = 0; index < 12; index++) {
      const account = createAccountWidget(`unavailable-${index}`)
      account.sizes.mobile = 'small'
      longLayout.widgets.push(account)
      longLayout.orders.desktop.push(account.id)
      longLayout.orders.mobile.push(account.id)
    }
    await page.addInitScript(({ key, value }) => {
      localStorage.setItem(key, JSON.stringify({ version: 1, revision: 'long-home-fixture', value }))
    }, { key: homeKey, value: longLayout })
    await page.goto('/#/')
    const dialog = await openEditor(page)
    for (const name of ['添加收支日历', '添加借贷往来', '添加家庭支出', '添加AI 分析']) {
      await dialog.getByRole('button', { name, exact: true }).click()
    }
    const original = await rows(page).evaluateAll(elements => elements.map(element => element.getAttribute('data-display-id')))
    const handle = dialog.getByRole('button', { name: '排列账户净值', exact: true })
    await handle.scrollIntoViewIfNeeded()
    const source = await center(handle)
    const footer = await center(dialog.getByRole('button', { name: '完成', exact: true }))
    const input = await pointerInput(page, width === 390 && browserName === 'chromium')
    try {
      await input.start(source.x, source.y)
      await input.move(source.x, footer.y)
      await input.end()
      expect(await rows(page).evaluateAll(elements => elements.map(element => element.getAttribute('data-display-id')))).toEqual(original)
      const start = await center(handle)
      const target = await center(dialog.locator('[data-display-id="accounts"]'))
      await input.start(start.x, start.y)
      await input.move(start.x, target.y)
      await page.keyboard.press('Escape')
      await input.end()
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('.is-dragging')).toHaveCount(0)
      expect(await rows(page).evaluateAll(elements => elements.map(element => element.getAttribute('data-display-id')))).toEqual(original)
      const scroller = dialog.locator('.finance-dialog-body')
      const scrollBefore = await scroller.evaluate(element => ({ top: element.scrollTop, height: element.scrollHeight }))
      const pageScrollBefore = await page.getByRole('main').evaluate(element => element.scrollTop)
      const edge = (await scroller.boundingBox())!
      const begin = await center(handle)
      await input.start(begin.x, begin.y)
      await input.move(begin.x, edge.y + edge.height - 12)
      await page.clock.runFor(320)
      expect(await scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(scrollBefore.top + 30)
      expect(await scroller.evaluate(element => element.scrollHeight)).toBe(scrollBefore.height)
      expect(await page.getByRole('main').evaluate(element => element.scrollTop)).toBe(pageScrollBefore)
      await page.keyboard.press('Escape')
      await input.end()
      expect(await rows(page).evaluateAll(elements => elements.map(element => element.getAttribute('data-display-id')))).toEqual(original)
      expect(JSON.parse((await storedHome(page))!).value).toEqual(longLayout)
      await dialog.getByRole('button', { name: '取消', exact: true }).click()
      await expect(page.getByRole('button', { name: '首页卡片', exact: true })).toBeFocused()
      expect(errors).toEqual([])
    } finally { await input.close() }
  })
}

async function seedLongHome(page: Page) {
  const layout = createDefaultHomeLayout()
  for (let index = 0; index < 18; index++) {
    const account = createAccountWidget(`long-list-${index}`)
    layout.widgets.push(account)
    layout.orders.desktop.push(account.id)
    layout.orders.mobile.push(account.id)
  }
  await page.addInitScript(({ key, value }) => {
    localStorage.setItem(key, JSON.stringify({ version: 1, revision: 'long-list-regression', value }))
  }, { key: homeKey, value: layout })
  return layout
}

async function insideScrollport(handle: Locator, inset = 0) {
  return handle.evaluate((element, inset) => {
    const viewport = element.closest('.finance-dialog-body')!.getBoundingClientRect()
    const bounds = element.getBoundingClientRect()
    return bounds.top >= viewport.top + inset && bounds.bottom <= viewport.bottom - inset
  }, inset)
}

for (const width of [390, 1440]) for (const scheme of ['light', 'dark'] as const) {
  test(`long list edge dragging cannot grow a blank scroll range at ${width} ${scheme}`, async ({ page, browserName }, info) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    const errors = await financeFixture(page)
    const layout = await seedLongHome(page)
    await page.goto('/#/')
    const dialog = await openEditor(page)
    for (const name of ['添加收支日历', '添加借贷往来', '添加家庭支出', '添加AI 分析']) {
      await dialog.getByRole('button', { name, exact: true }).click()
    }
    const handle = rows(page).last().getByRole('button', { name: /^排列/ })
    await handle.scrollIntoViewIfNeeded()
    const scroller = dialog.locator('.finance-dialog-body')
    const height = await scroller.evaluate(element => element.scrollHeight)
    const order = await rows(page).evaluateAll(elements => elements.map(element => element.getAttribute('data-display-id')))
    const source = await center(handle)
    const viewport = (await scroller.boundingBox())!
    const input = await pointerInput(page, width === 390 && browserName === 'chromium')
    try {
      await input.start(source.x, source.y)
      await input.move(source.x, viewport.y + viewport.height - 12)
      for (let sample = 0; sample < 4; sample++) {
        await page.clock.runFor(400)
        expect(await scroller.evaluate(element => element.scrollHeight), 'drag feedback must not add scrollable space').toBe(height)
      }
      await page.screenshot({ path: info.outputPath(`long-drag-${width}-${scheme}.png`) })
      await page.keyboard.press('Escape')
      await input.end()
      await expect(handle).toBeFocused()
      expect(await insideScrollport(handle)).toBe(true)
      expect(await rows(page).evaluateAll(elements => elements.map(element => element.getAttribute('data-display-id')))).toEqual(order)
      expect(JSON.parse((await storedHome(page))!).value).toEqual(layout)
      expect(errors).toEqual([])
    } finally { await input.close() }
  })

  test(`Escape from tap sorting restores the surviving handle at ${width} ${scheme}`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    const errors = await financeFixture(page)
    await page.goto('/#/')
    const dialog = await openEditor(page)
    const handle = dialog.getByRole('button', { name: '排列本月预算', exact: true })
    await handle.click()
    const tabKey = process.platform === 'darwin' && browserName === 'webkit' ? 'Alt+Tab' : 'Tab'
    await handle.press(tabKey)
    await expect(dialog.getByRole('button', { name: '上移本月预算', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog.getByRole('group', { name: '调整本月预算位置', exact: true })).toHaveCount(0)
    await expect(handle).toBeFocused()
    expect(await insideScrollport(handle)).toBe(true)
    await handle.press(tabKey)
    await expect(dialog.getByRole('button', { name: '移除支出去向', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: '首页卡片', exact: true })).toBeFocused()
    expect(await storedHome(page)).toBeNull()
    expect(errors).toEqual([])
  })

  test(`Home and End sorting reveal the moved handle in a long list at ${width} ${scheme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    const errors = await financeFixture(page)
    const layout = await seedLongHome(page)
    await page.goto('/#/')
    const dialog = await openEditor(page)
    const handle = dialog.getByRole('button', { name: '排列账户净值', exact: true })
    await handle.press('End')
    await expect(rows(page).last()).toHaveAttribute('data-display-id', 'net-assets')
    await expect(handle).toBeFocused()
    expect(await insideScrollport(handle), 'End must reveal the card at its new position').toBe(true)
    await page.keyboard.press('Home')
    await expect(rows(page).first()).toHaveAttribute('data-display-id', 'net-assets')
    await expect(handle).toBeFocused()
    expect(await insideScrollport(handle), 'Home must reveal the card at its new position').toBe(true)
    await page.keyboard.press('End')
    await expect(rows(page).last()).toHaveAttribute('data-display-id', 'net-assets')
    expect(await insideScrollport(handle)).toBe(true)
    expect(JSON.parse((await storedHome(page))!).value).toEqual(layout)
    expect(errors).toEqual([])
  })

  test(`long list auto-scroll drops onto the visible row and reveals the moved card at ${width} ${scheme}`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    const errors = await financeFixture(page)
    const layout = await seedLongHome(page)
    await page.goto('/#/')
    const dialog = await openEditor(page)
    const handle = dialog.getByRole('button', { name: '排列账户净值', exact: true })
    const target = dialog.locator('[data-display-id="account-long-list-8"]')
    const targetHandle = target.locator('[data-card-order]')
    expect(await insideScrollport(targetHandle)).toBe(false)
    const source = await center(handle)
    const scroller = dialog.locator('.finance-dialog-body')
    const viewport = (await scroller.boundingBox())!
    const height = await scroller.evaluate(element => element.scrollHeight)
    const input = await pointerInput(page, width === 390 && browserName === 'chromium')
    try {
      await input.start(source.x, source.y)
      await input.move(source.x, viewport.y + viewport.height - 12)
      // Settle the target outside the edge-scroll band before releasing.
      for (let step = 0; step < 15 && !await insideScrollport(targetHandle, 48); step++) await page.clock.runFor(160)
      expect(await insideScrollport(targetHandle, 48)).toBe(true)
      // Exit the bottom edge-scroll band first so auto-scroll cannot shift target during measurement/move.
      await input.move(source.x, viewport.y + viewport.height / 2)
      expect(await scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(150)
      const destination = await center(target)
      await input.move(source.x, destination.y)
      await expect(target).toHaveClass(/is-target/)
      await input.end()
      await expect(rows(page).nth(14)).toHaveAttribute('data-display-id', 'account-long-list-8')
      await expect(rows(page).nth(15)).toHaveAttribute('data-display-id', 'net-assets')
      await expect(handle).toBeFocused()
      expect(await insideScrollport(handle)).toBe(true)
      expect(await scroller.evaluate(element => element.scrollHeight)).toBe(height)
      expect(JSON.parse((await storedHome(page))!).value).toEqual(layout)
      expect(errors).toEqual([])
    } finally { await input.close() }
  })

  for (const interruption of ['cancel', 'capture-loss'] as const) {
    test(`long list drag ${interruption} stops scrolling and allows another drag at ${width} ${scheme}`, async ({ page, browserName }) => {
      await page.setViewportSize({ width, height: 844 })
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      const errors = await financeFixture(page)
      const layout = await seedLongHome(page)
      await page.goto('/#/')
      const dialog = await openEditor(page)
      const handle = dialog.getByRole('button', { name: '排列账户净值', exact: true })
      const scroller = dialog.locator('.finance-dialog-body')
      const viewport = (await scroller.boundingBox())!
      await handle.evaluate(element => element.addEventListener('pointerdown', event => {
        element.dataset.testPointer = String((event as PointerEvent).pointerId)
      }, { once: true }))
      const source = await center(handle)
      const input = await pointerInput(page, width === 390 && browserName === 'chromium')
      try {
        await input.start(source.x, source.y)
        await input.move(source.x, viewport.y + viewport.height - 12)
        await page.clock.runFor(400)
        expect(await scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(30)
        if (interruption === 'cancel') await input.cancel(handle)
        else {
          await handle.evaluate(element => element.releasePointerCapture(Number(element.dataset.testPointer)))
          await input.move(source.x, viewport.y + viewport.height - 12)
          await input.end()
        }
        await expect(dialog.locator('.is-dragging, .is-target')).toHaveCount(0)
        const scroll = await scroller.evaluate(element => element.scrollTop)
        await page.clock.runFor(400)
        expect(await scroller.evaluate(element => element.scrollTop)).toBe(scroll)
        expect(await rows(page).evaluateAll(elements => elements.map(element => element.getAttribute('data-display-id')))).toEqual(layout.orders.mobile)
        await handle.scrollIntoViewIfNeeded()
        const retry = await center(handle)
        const destination = await center(dialog.locator('[data-display-id="accounts"]'))
        await input.start(retry.x, retry.y)
        await input.move(retry.x, destination.y)
        await input.end()
        await expect(rows(page).nth(4)).toHaveAttribute('data-display-id', 'accounts')
        await expect(rows(page).nth(5)).toHaveAttribute('data-display-id', 'net-assets')
        await expect(handle).toBeFocused()
        expect(JSON.parse((await storedHome(page))!).value).toEqual(layout)
        expect(errors).toEqual([])
      } finally { await input.close() }
    })
  }
}
