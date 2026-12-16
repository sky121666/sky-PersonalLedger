import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
import { orderNavigation } from './fixtures/navigationDisplay'

const navKey = 'personal-ledger:workspace:%2Fapi%2Fv1:928:navigation'
const initialPins = ['home', 'transactions', 'statistics', 'budgets', 'reminders', 'family', 'ai']
async function openFunctions(page: Page) {
  await page.getByRole('button', { name: /^(打开更多导航|更多导航)$/ }).click()
  return page.getByRole('region', { name: '更多功能', exact: true })
}
async function openEditor(page: Page) {
  const menu = await openFunctions(page)
  await menu.getByRole('button', { name: '常用导航', exact: true }).click()
  return page.getByRole('dialog', { name: '常用导航', exact: true })
}
async function pins(page: Page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)!).value.pinned, navKey)
}

for (const width of [320, 390, 768, 1440]) {
  test(`the directory is only for navigation and cancel returns focus at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await financeFixture(page, 'top')
    await page.goto('/#/inventory')
    const menu = await openFunctions(page)
    await expect(menu.getByRole('link')).toHaveCount(16)
    await expect(menu.getByRole('button')).toHaveCount(width < 768 ? 3 : 2)
    if (width < 768) await expect(menu.getByRole('button', { name: /切换到[深浅]色模式/ })).toBeVisible()
    await expect(menu.getByRole('link', { name: '物品', exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(menu.getByRole('link', { name: '设置', exact: true })).toBeVisible()
    await menu.getByRole('button', { name: '常用导航', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '常用导航', exact: true })
    await expect(dialog.getByRole('button', { name: '上移首页' })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: '不显示首页' })).toHaveCount(0)
    await orderNavigation(dialog)
    await expect(dialog.getByRole('button', { name: '上移明细', exact: true })).toBeDisabled()
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^(打开更多导航|更多导航)$/ })).toBeFocused()
    expect(await pins(page)).toEqual(initialPins)
  })
}

for (const width of [390, 1440]) {
  test(`keyboard adjacent moves keep focus and never save a draft early at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await financeFixture(page, width === 1440 ? 'rail' : 'top')
    await page.goto('/#/inventory')
    const dialog = await openEditor(page)
    await orderNavigation(dialog)
    const down = dialog.getByRole('button', { name: '下移明细', exact: true })
    await down.press('Enter')
    await expect(down).toBeFocused()
    await page.keyboard.press('Enter')
    expect(await pins(page)).toEqual(initialPins)
    const preview = dialog.getByRole('group', { name: width === 1440 ? '侧栏预览' : '手机底栏预览' })
    await expect(preview).toHaveText(width === 1440 ? '首页统计预算明细负债家庭AI 分析' : '首页统计预算明细')
    await dialog.getByRole('button', { name: '保存导航', exact: true }).press('Enter')
    await expect(dialog).toHaveCount(0)
    expect(await pins(page)).toEqual(['home', 'statistics', 'budgets', 'transactions', 'reminders', 'family', 'ai', 'more'])
  })
}

for (const width of [390, 1440]) for (const removed of ['source', 'target', 'all'] as const) {
  test(`another tab removing ${removed} protects the draft and focuses recovery at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await financeFixture(page, 'top')
    await page.goto('/#/inventory')
    const other = await page.context().newPage()
    await financeFixture(other)
    await other.goto('/#/inventory')
    await expect(other.getByRole('navigation', { name: '主导航' })).toBeVisible()
    await page.bringToFront()
    const dialog = await openEditor(page)
    await orderNavigation(dialog)
    await dialog.getByRole('button', { name: '下移明细', exact: true }).click()
    const updated = removed === 'all' ? ['home', 'more'] : initialPins.filter(id => id !== (removed === 'source' ? 'transactions' : 'statistics'))
    await other.evaluate(({ key, updated }) => {
      const value = JSON.parse(localStorage.getItem(key)!)
      value.revision = 'concurrent-removal'; value.value.pinned = updated
      localStorage.setItem(key, JSON.stringify(value))
    }, { key: navKey, updated })
    await expect(dialog.getByRole('button', { name: '载入最新设置', exact: true })).toBeFocused()
    await expect(dialog.getByRole('button', { name: '保存导航', exact: true })).toBeDisabled()
    expect(await pins(page)).toEqual(updated)
    await dialog.getByRole('button', { name: '载入最新设置', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '保存导航', exact: true })).toBeEnabled()
    if (removed === 'all') await expect(dialog.getByRole('listitem')).toHaveAttribute('data-display-id', 'home')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    expect(await pins(page)).toEqual(updated)
    await other.close()
  })
}

for (const version of [99, 'invalid']) {
  test(`unsupported or invalid navigation stays protected: ${version}`, async ({ page }) => {
    await financeFixture(page)
    await page.goto('/#/inventory')
    const raw = version === 'invalid' ? '{bad json' : JSON.stringify({ version, revision: 'future', value: { pinned: initialPins, mode: 'rail' } })
    await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: navKey, raw })
    await page.reload()
    const menu = await openFunctions(page)
    await expect(menu.getByRole('button', { name: '常用导航', exact: true })).toBeDisabled()
    await menu.getByRole('link', { name: '明细', exact: true }).click()
    await expect(page).toHaveURL(/#\/transactions$/)
    expect(await page.evaluate(key => localStorage.getItem(key), navKey)).toBe(raw)
  })
}

test('a projection change keeps the draft until the user chooses to reload', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await financeFixture(page, 'rail')
  await page.goto('/#/inventory')
  const dialog = await openEditor(page)
  await orderNavigation(dialog)
  await dialog.getByRole('button', { name: '下移明细', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(dialog.getByRole('alert')).toContainText('窗口布局已变化')
  await expect(dialog.getByRole('button', { name: '保存导航', exact: true })).toBeDisabled()
  expect(await pins(page)).toEqual(initialPins)
  await dialog.getByRole('button', { name: '载入最新设置', exact: true }).click()
  expect(await dialog.getByRole('listitem').evaluateAll(rows => rows.map(row => row.getAttribute('data-display-id')))).toEqual(initialPins)
  await expect(dialog.getByRole('button', { name: '保存导航', exact: true })).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.getByRole('button', { name: '更多导航', exact: true })).toBeFocused()
})

for (const width of [390, 1440]) {
  test(`a long sidebar selection stays accessible and cancellation preserves every entry at ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 700 })
    await financeFixture(page, 'rail')
    await page.goto('/#/inventory')
    const allPins = ['home', 'inventory', 'transactions', 'statistics', 'budgets', 'accounts', 'reminders', 'lendings', 'account-logs', 'family', 'ai', 'tags', 'report', 'categories', 'templates', 'more']
    await page.evaluate(({ key, allPins }) => localStorage.setItem(key, JSON.stringify({ version: 1, revision: 'all-pins', value: { mode: 'rail', pinned: allPins } })), { key: navKey, allPins })
    await page.reload()
    const dialog = await openEditor(page)
    if (width === 1440) {
      await orderNavigation(dialog)
      const down = dialog.getByRole('button', { name: '下移报告', exact: true })
      await down.press('Enter')
      await expect(down).toBeFocused()
      await expect(down).toBeInViewport({ ratio: 1 })
    } else {
      const report = dialog.getByRole('checkbox', { name: '报告', exact: true })
      await expect(report).toBeChecked()
      await expect(report).toContainText('更多中')
      await report.click()
      await expect(report).not.toBeChecked()
      expect(await pins(page)).toEqual(allPins)
    }
    await page.screenshot({ path: info.outputPath('long-display.png') })
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    expect(await pins(page)).toEqual(allPins)
  })
}
