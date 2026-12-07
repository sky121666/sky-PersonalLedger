import { expect, test } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
import { iconImageCSS } from './fixtures/iconImages'

test('long tag labels and unavailable icon images remain usable without changing stored values', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const errors = await financeFixture(page, 'top', { clock: false })
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'))
  const name = 'W'.repeat(50)
  const state = { offline: true }
  await page.route('https://api.iconify.design/**', route => {
    const url = new URL(route.request().url()), headers = { 'access-control-allow-origin': '*' }
    if (url.pathname === '/collections') return route.fulfill({ headers, json: { mdi: { palette: false } } })
    if (state.offline) return route.abort()
    return route.fulfill({ headers, contentType: 'text/css', body: iconImageCSS(url, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="black" d="M2 2h20v20H2z"/></svg>') })
  })
  await page.route('**/api/v1/tags', route => {
    if (route.request().method() !== 'GET') throw Error('Read only')
    return route.fulfill({ json: { code: 0, data: [{ id: 'long', name, icon: 'mdi:tag' }, { id: 'plain', name: '无自定义图标', icon: '' }] } })
  })
  await page.goto('/#/transactions')
  await page.getByRole('button', { name: '记一笔', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新增交易', exact: true })
  const tag = dialog.getByRole('button', { name, exact: true })
  await expect(tag.locator('.iconify-glyph')).toHaveAttribute('data-state', 'failed')
  await expect(tag.locator('svg')).toBeVisible()
  await tag.click(); await expect(tag).toHaveAttribute('aria-pressed', 'true')
  const plain = dialog.getByRole('button', { name: '无自定义图标', exact: true })
  await expect(plain.locator('svg')).toBeVisible()
  expect(await tag.evaluate(el => el.getBoundingClientRect().width)).toBeLessThanOrEqual(await dialog.locator('.finance-dialog-body').evaluate(el => el.clientWidth))
  expect(await tag.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({ path: info.outputPath('long-tag-offline.png') })
  state.offline = false
  await dialog.getByRole('button', { name: '关闭交易表单', exact: true }).click()
  await page.getByRole('button', { name: '记一笔', exact: true }).click()
  await expect(tag.locator('.iconify-glyph')).toHaveAttribute('data-state', 'ready')
  await expect(tag).toHaveText(name)
  await dialog.getByRole('button', { name: '关闭交易表单', exact: true }).click()
  expect(errors).toEqual([])
})
