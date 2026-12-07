import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
import { orderNavigation, hideNavigationItem } from './fixtures/navigationDisplay'

const navKey = 'personal-ledger:workspace:%2Fapi%2Fv1:928:navigation'
async function openDisplay(page: Page) {
  await page.getByRole('button', { name: /^(打开更多导航|更多导航)$/ }).click()
  const edit = page.getByRole('button', { name: '常用导航', exact: true })
  await expect(edit).toBeVisible()
  await edit.click()
  return page.getByRole('dialog', { name: '常用导航', exact: true })
}
async function stored(page: Page) { return page.evaluate(key => localStorage.getItem(key), navKey) }

for (const width of [320, 390, 768, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`navigation display replaces an explicit slot and saves once at ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    const errors = await financeFixture(page, 'top')
    await page.goto('/#/inventory')
    const before = await stored(page)
    const dialog = await openDisplay(page)
    await dialog.getByRole('checkbox', { name: '物品', exact: true }).click()
    const replace = dialog.getByRole('group', { name: '选择替换的导航入口' })
    await expect(replace).toBeVisible()
    await expect(replace.getByRole('button', { name: '替换首页', exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(replace).toHaveCount(0)
    await expect(dialog).toBeVisible()
    await dialog.getByRole('checkbox', { name: '物品', exact: true }).click()
    await replace.getByRole('button', { name: '替换统计', exact: true }).click()
    await expect(dialog.getByRole('checkbox', { name: '物品', exact: true })).toBeFocused()
    await orderNavigation(dialog)
    await dialog.getByRole('button', { name: '上移物品', exact: true }).click()
    await orderNavigation(dialog)
    await expect(dialog.getByRole('button', { name: '上移物品', exact: true })).toBeDisabled()
    expect(await stored(page)).toBe(before)
    await page.screenshot({ path: info.outputPath('navigation-display.png') })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const value = JSON.parse((await stored(page))!)
    expect(value.value.pinned).toEqual(['home', 'inventory', 'transactions', 'budgets', 'reminders', 'family', 'ai', 'more'])
    await page.reload()
    await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('button').nth(1)).toHaveText('物品')
    expect(errors).toEqual([])
  })
}

test('cancel and saving an untouched display preserve existing overflow preferences', async ({ page }) => {
  await financeFixture(page, 'top')
  await page.goto('/#/inventory')
  const before = await stored(page)
  let dialog = await openDisplay(page)
  await hideNavigationItem(dialog, '明细')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  expect(await stored(page)).toBe(before)
  dialog = await openDisplay(page)
  await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(await stored(page)).toBe(before)
})

test('failed save keeps the navigation draft and can retry without changing the live bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await financeFixture(page, 'top')
  await page.goto('/#/inventory')
  const before = await stored(page)
  const dialog = await openDisplay(page)
  await orderNavigation(dialog)
  await dialog.getByRole('button', { name: '下移明细', exact: true }).click()
  await page.evaluate(key => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (name, value) {
      if (name === key) { Storage.prototype.setItem = original; throw new DOMException('Fixture quota', 'QuotaExceededError') }
      return original.call(this, name, value)
    }
  }, navKey)
  await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('尚未保存')
  expect(await stored(page)).toBe(before)
  await dialog.getByRole('button', { name: '保存导航', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(JSON.parse((await stored(page))!).value.pinned).toEqual(['home', 'statistics', 'transactions', 'budgets', 'reminders', 'family', 'ai', 'more'])
})

test('Escape cancels replacement even when focus is on the dialog header', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await financeFixture(page, 'top')
  await page.goto('/#/inventory')
  const before = await stored(page)
  const dialog = await openDisplay(page)
  await dialog.getByRole('checkbox', { name: '物品', exact: true }).click()
  await dialog.getByRole('button', { name: '关闭常用导航', exact: true }).focus()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('group', { name: '选择替换的导航入口' })).toHaveCount(0)
  await expect(dialog.getByRole('checkbox', { name: '物品', exact: true })).toBeFocused()
  expect(await stored(page)).toBe(before)
})
