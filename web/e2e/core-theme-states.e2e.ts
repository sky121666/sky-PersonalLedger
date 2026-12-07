import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'
import { THEME_IDS } from '../src/design-system/themes/contract'

test.use({ serviceWorkers: 'block' })

async function preview(page: Page, theme: string, scheme: string) {
  await page.evaluate(({ theme, scheme }) => {
    const root = document.documentElement
    root.setAttribute('data-ledger-theme', theme)
    root.setAttribute('data-ledger-scheme', scheme)
    root.classList.toggle('dark', scheme === 'dark')
    root.style.colorScheme = scheme
  }, { theme, scheme })
}

// Composite transparent CSS layers; these controls have solid, non-gradient fills.
async function contrast(locator: Locator) {
  return locator.evaluate(element => {
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (color: string) => {
      context.clearRect(0, 0, 1, 1); context.fillStyle = color; context.fillRect(0, 0, 1, 1)
      return [...context.getImageData(0, 0, 1, 1).data]
    }
    const composite = (front: number[], back: number[]) => back.map((channel, i) => front[i]! * front[3]! / 255 + channel * (1 - front[3]! / 255))
    const luminance = (color: number[]) => color.map(c => c / 255 <= .04045 ? c / 255 / 12.92 : ((c / 255 + .055) / 1.055) ** 2.4)
      .reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i]!, 0)
    const layers: number[][] = []
    for (let node: Element | null = element; node; node = node.parentElement) layers.unshift(rgba(getComputedStyle(node).backgroundColor))
    const background = layers.reduce((back, front) => composite(front, back), [255, 255, 255])
    const a = luminance(composite(rgba(getComputedStyle(element).color), background)), b = luminance(background)
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
  })
}

test('四主题明暗下记账按钮、分段和长内容可读，切换保留编辑与配置', async ({ page }, info) => {
  const errors = await financeFixture(page, 'top', { contextRoutes: true })
  await page.setViewportSize({ width: 320, height: 850 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/#/transactions')
  await page.getByRole('button', { name: '记一笔', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新增交易', exact: true })
  await dialog.locator('#transaction-amount').fill('12345678.90')
  await dialog.getByRole('button', { name: '选择餐饮分类', exact: true }).click()
  await dialog.locator('#transaction-account').selectOption('bank')
  await dialog.locator('#transaction-remark').fill('长中文备注用于核验切换主题时输入与焦点不丢失')
  const prefs = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map(key => [key, localStorage.getItem(key)])))
  const submit = dialog.getByRole('button', { name: '保存记录', exact: true })
  await expect(submit).toBeEnabled()
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    expect(await contrast(submit), `${theme}/${scheme} 保存文字`).toBeGreaterThanOrEqual(4.5)
    expect(await contrast(dialog.getByRole('group', { name: '交易类型', exact: true }).locator('[aria-pressed="true"]')), `${theme}/${scheme} 分段文字`).toBeGreaterThanOrEqual(4.5)
    for (const selector of ['#transaction-amount', '#transaction-account', '#transaction-remark']) {
      expect(await contrast(dialog.locator(selector)), `${theme}/${scheme} ${selector}`).toBeGreaterThanOrEqual(4.5)
    }
    await expect(dialog.locator('#transaction-remark')).toBeFocused()
    expect(Number(await dialog.locator('#transaction-amount').inputValue())).toBe(12345678.90)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth), `${theme}/${scheme} 弹窗裁切`).toBeLessThanOrEqual(1)
    expect(await dialog.locator('.finance-dialog-body').evaluate(el => el.scrollWidth - el.clientWidth), `${theme}/${scheme} 弹窗内容裁切`).toBeLessThanOrEqual(1)
    const box = await submit.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(320)
    expect(box!.y + box!.height).toBeLessThanOrEqual(850)
    await page.screenshot({ path: info.outputPath(`editor-${theme}-${scheme}.png`), animations: 'disabled' })
  }
  expect(await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map(key => [key, localStorage.getItem(key)])))).toEqual(prefs)
  expect(errors).toEqual([])
})

test('四主题明暗账户、明细、预算和日历键盘选中态保持可读与320px布局', async ({ page }, info) => {
  test.setTimeout(60_000)
  const errors = await financeFixture(page, 'top', { contextRoutes: true })
  await page.setViewportSize({ width: 320, height: 850 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    localStorage.setItem('personal-ledger:workspace:%2Fapi%2Fv1:928:home', JSON.stringify({ version: 1, revision: 'theme-calendar', value: {
      widgets: [{ id: 'calendar', kind: 'calendar', config: {}, sizes: { desktop: 'large', mobile: 'large' } }],
      orders: { desktop: ['calendar'], mobile: ['calendar'] },
    } }))
  })
  await page.goto('/#/accounts')
  for (const route of ['accounts', 'transactions?keyword=家庭', 'budgets', '']) {
    await page.evaluate(route => { location.hash = '/' + route }, route)
    const ready = route === 'accounts' ? '.account-card-face' : route.startsWith('transactions') ? '.transaction-row' : route === 'budgets' ? '[role="progressbar"]' : '.calendar-day'
    await expect(page.locator(ready).first()).toBeVisible()
    for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
      await preview(page, theme, scheme)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route}/${theme}/${scheme}`).toBe(true)
      if (route.startsWith('transactions')) expect(await contrast(page.locator('.transaction-filter-count'))).toBeGreaterThanOrEqual(4.5)
      if (route === '') {
        const selected = page.locator('.calendar-day[aria-pressed="true"]')
        await selected.focus()
        await selected.press('ArrowRight')
        const focused = page.locator('.calendar-day:focus')
        await expect(focused).toHaveCount(1)
        await focused.press('Enter')
        expect(await contrast(page.locator('.calendar-day[aria-pressed="true"] .calendar-date')), `${theme}/${scheme} 日历`).toBeGreaterThanOrEqual(4.5)
        await expect(page.locator('.calendar-date').first()).toHaveCSS('transition-duration', '0s')
      }
      if (route === 'budgets') {
        await expect(page.getByRole('progressbar', { name: '月度总预算使用率' })).toHaveAttribute('aria-valuenow', '20')
        await expect(page.getByRole('progressbar', { name: '月度总预算使用率' }).locator('div')).toHaveCSS('transition-duration', '0s')
      }
      await page.screenshot({ path: info.outputPath(`${route.split('?')[0] || 'calendar'}-${theme}-${scheme}.png`), animations: 'disabled' })
    }
  }
  expect(errors).toEqual([])
})
