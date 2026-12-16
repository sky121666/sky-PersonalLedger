import { expect, type Locator, type Page } from '@playwright/test'

export function moreNavigation(page: Page) {
  return page.getByRole('button', { name: /^(打开更多导航|更多导航)$/ })
}

export async function openFunctions(page: Page) {
  await moreNavigation(page).click()
  return page.getByRole('region', { name: '更多功能', exact: true })
}

export async function changeWorkspaceScheme(page: Page, scheme: 'dark' | 'light') {
  const mobile = (page.viewportSize()?.width ?? 1280) < 768
  if (mobile) await openFunctions(page)
  await page.getByRole('button', { name: scheme === 'dark' ? '切换到深色模式' : '切换到浅色模式', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', scheme)
  if (mobile) await page.getByRole('button', { name: '关闭更多导航', exact: true }).click()
}

export async function openNavigationDisplay(page: Page) {
  const menu = page.getByRole('region', { name: '更多功能', exact: true })
  if (!await menu.isVisible()) await openFunctions(page)
  await menu.getByRole('button', { name: '常用导航', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '常用导航', exact: true })
  await expect(dialog).toBeVisible()
  await expect(menu).toHaveCount(0)
  await expect(dialog.locator('ol [data-display-id=more]')).toHaveCount(0)
  await expect(dialog.locator('.navigation-display-more svg')).toBeVisible()
  await expect(dialog.getByRole('button', { name: /^(上移|下移|不显示)(首页|更多)$/ })).toHaveCount(0)
  await orderNavigation(dialog)
  return dialog
}

export async function orderNavigation(dialog: Locator) {
  const toggle = dialog.getByRole('button', { name: '调整顺序', exact: true })
  if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click()
}

export async function chooseNavigation(dialog: Locator) {
  const toggle = dialog.getByRole('button', { name: '选择功能', exact: true })
  if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click()
}

export async function hideNavigationItem(dialog: Locator, label: string) {
  await chooseNavigation(dialog)
  const choice = dialog.getByRole('checkbox', { name: label, exact: true })
  await expect(choice).toBeChecked()
  await choice.click()
}

export async function showNavigationItem(dialog: Locator, label: string) {
  await chooseNavigation(dialog)
  const choice = dialog.getByRole('checkbox', { name: label, exact: true })
  await expect(choice).not.toBeChecked()
  await choice.click()
}

export function navigationDraft(dialog: Locator) {
  // Only configurable primary entries are rendered; More is a fixed accessory.
  return dialog.locator('ol [data-display-id]:not([data-display-id="more"])').evaluateAll(rows => rows.map(row => row.getAttribute('data-display-id')))
}

export function storedNavigation(page: Page, key: string) {
  return page.evaluate(key => localStorage.getItem(key), key)
}

export async function observeNavigationWrites(page: Page, key: string) {
  await page.evaluate(key => {
    const original = Storage.prototype.setItem
    const counts = window as typeof window & { fixtureNavigationWrites: number }
    counts.fixtureNavigationWrites = 0
    Storage.prototype.setItem = function (name, value) {
      if (name === key) counts.fixtureNavigationWrites++
      return original.call(this, name, value)
    }
  }, key)
  return () => page.evaluate(() => (window as typeof window & { fixtureNavigationWrites: number }).fixtureNavigationWrites)
}

export async function failNextNavigationSave(page: Page, key: string) {
  await page.evaluate(key => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (name, value) {
      if (name === key) {
        Storage.prototype.setItem = original
        throw new DOMException('Fixture quota', 'QuotaExceededError')
      }
      return original.call(this, name, value)
    }
  }, key)
}
