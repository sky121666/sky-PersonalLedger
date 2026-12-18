import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'
import { THEME_IDS } from '../src/design-system/themes/contract'

test.use({ serviceWorkers: 'block', viewport: { width: 320, height: 850 } })

const longName = '工作日午餐Lunch'.repeat(10)
const longAccount = '家庭日常现金账户'.repeat(12)
const longCategory = '历史餐饮分类'.repeat(12)
const template = {
  id: 'lunch', user_id: 928, name: longName, type: 'expense', amount: 12345678.90,
  account_id: 'cash', category_id: 'food', remark: '长备注保留原始信息'.repeat(15), used_count: 23,
  last_used_at: null, created_at: '', updated_at: '',
}
const templates = [template,
  { ...template, id: 'salary', name: '工资收入', type: 'income', amount: 8765.43, category_id: 'salary', remark: '' },
  { ...template, id: 'variable', name: '临时开销', amount: 0, account_id: 'missing', category_id: null, remark: '' },
]

async function setup(page: Page) {
  const errors = await financeFixture(page, 'top', { contextRoutes: true })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const writes: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/v1/') && request.method() !== 'GET' && url.pathname !== '/api/v1/auth/refresh') {
      writes.push(`${request.method()} ${url.pathname}`)
    }
  })
  await page.context().route('**/api/v1/templates', async route => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ json: { code: 0, data: { list: templates } } })
  })
  await page.context().route(url => url.pathname === '/api/v1/accounts', async route => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ json: { code: 0, data: {
    list: [{ id: 'cash', name: longAccount, type: 'cash', initial_balance: 100,
      current_balance: 100, is_archived: false, color: '#00ff00', icon: 'legacy-wallet', total_paid: 0, sort_order: 0 }],
    total_assets: 100, total_liabilities: 0, net_assets: 100,
    } } })
  })
  await page.context().route(url => url.pathname === '/api/v1/categories', async route => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ json: { code: 0, data: { list: [
    { id: 'food', name: longCategory, type: 'expense', color: '#22c55e', icon: '🍜', sort_order: 0 },
    { id: 'salary', name: '工资', type: 'income', color: '#123abc', icon: 'legacy-income', sort_order: 1 },
    ] } } })
  })
  return { errors, writes }
}

async function preview(page: Page, theme: string, scheme: string) {
  await page.evaluate(({ theme, scheme }) => {
    const root = document.documentElement
    root.dataset.ledgerTheme = theme
    root.dataset.ledgerScheme = scheme
    root.classList.toggle('dark', scheme === 'dark')
    root.style.colorScheme = scheme
  }, { theme, scheme })
}

// Only solid/transparent text surfaces. SelectionControl paints its selected
// background on a sibling marker, so include that actual layer and its bounds.
async function contrast(locator: Locator) {
  return locator.evaluate(element => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (color: string) => {
      canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1)
      return [...canvas.getImageData(0, 0, 1, 1).data]
    }
    const composite = (front: number[], back: number[]) => back.map((channel, i) => front[i]! * front[3]! / 255 + channel * (1 - front[3]! / 255))
    const luminance = (color: number[]) => color.map(c => c / 255 <= .04045 ? c / 255 / 12.92 : ((c / 255 + .055) / 1.055) ** 2.4)
      .reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i]!, 0)
    const layers: number[][] = []
    for (let node: Element | null = element; node; node = node.parentElement) {
      layers.unshift(rgba(getComputedStyle(node).backgroundColor))
      if (node === element && node.matches('.finance-selection > button[aria-pressed="true"]')) {
        const marker = node.parentElement!.querySelector('.finance-selection-marker')!
        const buttonBox = node.getBoundingClientRect(), markerBox = marker.getBoundingClientRect()
        if (Math.abs(buttonBox.left - markerBox.left) > 1 || Math.abs(buttonBox.width - markerBox.width) > 1
          || Math.abs(buttonBox.top - markerBox.top) > 1 || Math.abs(buttonBox.height - markerBox.height) > 1) {
          throw new Error('Selected marker does not cover the selected control')
        }
        layers.unshift(rgba(getComputedStyle(marker).backgroundColor))
      }
    }
    const background = layers.reduce((back, front) => composite(front, back), [255, 255, 255])
    const a = luminance(composite(rgba(getComputedStyle(element).color), background)), b = luminance(background)
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
  })
}

async function fits(page: Page, scope: Locator) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  expect(await scope.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
  const box = await scope.boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(-1)
  expect(box!.x + box!.width).toBeLessThanOrEqual(321)
}

async function fullTextFits(locator: Locator) {
  const geometry = await locator.evaluate(element => {
    const box = element.getBoundingClientRect()
    const range = document.createRange()
    range.selectNodeContents(element)
    const text = range.getBoundingClientRect()
    return { clipped: text.left < box.left - 1 || text.right > box.right + 1 || text.bottom > box.bottom + 1,
      overflow: element.scrollWidth - element.clientWidth }
  })
  expect(geometry.clipped).toBe(false)
  expect(geometry.overflow).toBeLessThanOrEqual(1)
}

async function storage(page: Page) {
  return page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }))
}

test('模板四主题明暗320px：长名、金额、类型选中、错误及输入跨主题保全与取消焦点', async ({ page }, info) => {
  test.setTimeout(90_000)
  const audit = await setup(page)
  await page.goto('/#/templates')
  const cards = page.locator('article')
  await expect(cards).toHaveCount(3)
  const before = await storage(page)
  const ratios: Record<string, number> = {}
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    for (const card of await cards.all()) {
      await fits(page, card)
      await fullTextFits(card.getByRole('heading'))
      await fullTextFits(card.locator('.font-nums'))
      for (const target of [card.getByRole('heading'), card.locator('.font-nums'), card.locator('p').first(), card.getByRole('button', { name: '使用模板' })]) {
        const value = await contrast(target)
        ratios[`${theme}/${scheme}/${await target.innerText()}`] = value
        expect(value).toBeGreaterThanOrEqual(4.5)
      }
    }
    await expect(cards.first().getByRole('heading')).toHaveText(longName)
    await expect(cards.first()).toContainText('¥12345678.90')
    await expect(cards.nth(1)).toContainText('¥8765.43')
    await expect(cards.nth(2)).toContainText('可变金额')
    await page.screenshot({ path: info.outputPath(`templates-${theme}-${scheme}.png`), fullPage: true, animations: 'disabled' })
  }
  const add = page.getByRole('button', { name: '添加模板', exact: true })
  await add.click()
  const dialog = page.getByRole('dialog', { name: '创建快捷模板', exact: true })
  await dialog.getByRole('button', { name: '支出', exact: true }).press('ArrowRight')
  await expect(dialog.getByRole('button', { name: '收入', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByLabel('模板名称', { exact: true }).fill(longName)
  await dialog.getByLabel('默认金额', { exact: true }).fill('-1')
  await dialog.getByRole('button', { name: '保存模板', exact: true }).click()
  await expect(dialog.getByLabel('默认金额', { exact: true })).toBeFocused()
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    await expect(dialog.getByLabel('模板名称', { exact: true })).toHaveValue(longName)
    await expect(dialog.getByLabel('默认金额', { exact: true })).toHaveValue('-1')
    await expect(dialog.getByLabel('默认金额', { exact: true })).toBeFocused()
    await expect(dialog.getByLabel('分类', { exact: true })).toHaveValue('salary')
    for (const target of [dialog.locator('[aria-pressed="true"]'), dialog.getByRole('alert'), dialog.getByLabel('模板名称', { exact: true }), dialog.getByRole('button', { name: '保存模板', exact: true })]) {
      const label = await target.getAttribute('aria-label') || await target.innerText()
      const value = await contrast(target)
      ratios[`${theme}/${scheme}/form/${label}`] = value
      expect(value, `${theme}/${scheme} ${label}`).toBeGreaterThanOrEqual(4.5)
    }
    await fits(page, dialog)
    await fits(page, dialog.locator('.finance-dialog-body'))
    await fits(page, dialog.getByLabel('账户', { exact: true }))
    await page.screenshot({ path: info.outputPath(`create-${theme}-${scheme}.png`), animations: 'disabled' })
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(add).toBeFocused()
  expect(await storage(page)).toEqual(before)
  expect(audit.errors).toEqual([])
  expect(audit.writes).toEqual([])
  await info.attach('template-contrast-ratios', { contentType: 'application/json', body: JSON.stringify(ratios) })
})

test('模板使用与删除弹窗：四主题明暗320px长标题、金额错误和取消回到原卡片', async ({ page }, info) => {
  test.setTimeout(90_000)
  const audit = await setup(page)
  await page.goto('/#/templates')
  const card = page.locator('article').first()
  const use = card.getByRole('button', { name: '使用模板', exact: true })
  await use.click()
  const dialog = page.getByRole('dialog', { name: `使用「${longName}」`, exact: true })
  await dialog.getByLabel('金额', { exact: true }).fill('0')
  await dialog.getByRole('button', { name: '确认记账', exact: true }).click()
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    await expect(dialog.getByLabel('金额', { exact: true })).toHaveValue('0')
    await expect(dialog.getByLabel('金额', { exact: true })).toBeFocused()
    expect(await contrast(dialog.getByRole('alert'))).toBeGreaterThanOrEqual(4.5)
    await fits(page, dialog)
    await fits(page, dialog.locator('.finance-dialog-body'))
    await fullTextFits(dialog.getByRole('heading'))
    await page.screenshot({ path: info.outputPath(`apply-${theme}-${scheme}.png`), animations: 'disabled' })
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(use).toBeFocused()
  const remove = card.getByRole('button', { name: `删除模板 ${longName}`, exact: true })
  await remove.click()
  const confirmation = page.getByRole('dialog', { name: `删除「${longName}」？`, exact: true })
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    await fits(page, confirmation)
    await fullTextFits(confirmation.getByRole('heading'))
    expect(await contrast(confirmation.getByRole('button', { name: '删除', exact: true }))).toBeGreaterThanOrEqual(4.5)
  }
  await confirmation.getByRole('button', { name: '取消', exact: true }).click()
  await expect(confirmation).toBeHidden()
  await expect(remove).toBeFocused()
  expect(audit.errors).toEqual([])
  expect(audit.writes).toEqual([])
})

for (const width of [320, 390]) for (const outcome of ['failure', 'success']) {
  test(`F1 模板重试中点击标题后不抢回焦点 ${width}px ${outcome}`, async ({ page }) => {
    const audit = await setup(page)
    await page.setViewportSize({ width, height: 850 })
    let attempts = 0
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    await page.context().route('**/api/v1/templates', async route => {
      if (route.request().method() !== 'GET') return route.fallback()
      attempts++
      if (attempts === 2) await pending
      await route.fulfill(attempts === 1 || outcome === 'failure'
        ? { status: 503, json: { code: 500, message: '模板临时不可用' } }
        : { json: { code: 0, data: { list: templates } } })
    })
    await page.goto('/#/templates')
    const retry = page.getByRole('button', { name: '重新加载', exact: true })
    await expect(retry).toBeEnabled()
    const heading = page.getByRole('heading', { name: '快捷模板', exact: true })
    await heading.click()
    const tabKey = process.platform === 'darwin' && page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab'
    await page.keyboard.press(tabKey)
    await expect(page.getByRole('button', { name: /^周期账单/ })).toBeFocused()
    await page.keyboard.press(tabKey)
    await expect(retry).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: '重新加载中…', exact: true })).toBeDisabled()
    await heading.click()
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BODY')
    release()
    if (outcome === 'failure') await expect(retry).toBeEnabled()
    else await expect(page.locator('article')).toHaveCount(3)
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BODY')
    expect(attempts).toBe(2)
    expect(audit.errors).toEqual([])
    expect(audit.writes).toEqual([])
  })
}

for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
  test(`模板读取失败重试焦点与禁用 320px ${theme}/${scheme}`, async ({ page }) => {
    const audit = await setup(page)
    let attempts = 0
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    await page.context().route('**/api/v1/templates', async route => {
      if (route.request().method() !== 'GET') return route.fallback()
      attempts++
      if (attempts === 2) await pending
      await route.fulfill(attempts <= 2
        ? { status: 503, json: { code: 500, message: '模板临时不可用' } }
        : { json: { code: 0, data: { list: templates } } })
    })
    await page.goto('/#/templates')
    const retry = page.getByRole('button', { name: '重新加载', exact: true })
    await expect(retry).toBeEnabled()
    await preview(page, theme, scheme)
    expect(await contrast(retry)).toBeGreaterThanOrEqual(4.5)
    expect(await contrast(page.getByRole('status').filter({ hasText: '模板加载失败' }))).toBeGreaterThanOrEqual(4.5)
    await page.getByRole('heading', { name: '快捷模板', exact: true }).click()
    const tabKey = process.platform === 'darwin' && page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab'
    await page.keyboard.press(tabKey)
    await expect(page.getByRole('button', { name: /^周期账单/ })).toBeFocused()
    await page.keyboard.press(tabKey)
    await expect(retry).toBeFocused()
    await page.keyboard.press('Enter')
    const busy = page.getByRole('button', { name: '重新加载中…', exact: true })
    await expect(busy).toBeDisabled()
    await expect(busy).toHaveAttribute('aria-busy', 'true')
    await expect(page.getByRole('button', { name: '添加模板', exact: true })).toBeDisabled()
    release()
    await expect(retry).toBeEnabled()
    await expect(retry).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.locator('article')).toHaveCount(3)
    await expect(page.getByRole('region', { name: '快捷模板列表', exact: true })).toBeFocused()
    expect(attempts).toBe(3)
    expect(audit.errors).toEqual([])
    expect(audit.writes).toEqual([])
  })
}
