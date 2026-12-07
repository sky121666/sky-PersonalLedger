import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
import { iconImageCSS } from './fixtures/iconImages'

const sets = { ph: { name: 'Phosphor', total: 70, palette: false, license: { title: 'MIT', url: 'https://opensource.org/license/mit' } }, twemoji: { name: 'Twemoji', total: 1, palette: true }, 'game-icons': { name: 'Game Icons', total: 1, palette: false } }
const mono = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="black" d="M2 8 12 2 22 8v2H2zM4 12h3v7H4zm6 0h4v7h-4zm7 0h3v7h-3zM2 21h20v2H2z"/></svg>'
const colored = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#dc4c50" d="M2 2h10v20H2z"/><path fill="#159b67" d="M12 2h10v20H12z"/></svg>'
async function assets(page: Page) {
  const state = { failSearch: false, failDirectory: false, failImage: false, queries: [] as string[] }
  await page.route('https://api.iconify.design/**', async route => {
    const url = new URL(route.request().url())
    const headers = { 'access-control-allow-origin': '*' }
    if (url.pathname === '/collections') return route.fulfill({ headers, status: state.failDirectory ? 503 : 200, json: state.failDirectory ? {} : sets })
    if (url.pathname === '/search') {
      const q = url.searchParams.get('query')!; state.queries.push(q)
      return route.fulfill({ headers, status: state.failSearch ? 503 : 200, json: { icons: q === 'unmatched' ? [] : q === 'long' ? [`ph:${'x'.repeat(99)}`] : ['ph:bank', 'twemoji:bank', 'game-icons:pay-money'], collections: sets } })
    }
    if (url.pathname === '/collection') return route.fulfill({ headers, json: { uncategorized: Array.from({ length: 70 }, (_, i) => `icon-${i}`) } })
    if (url.pathname.endsWith('.json')) return route.fulfill({ headers, json: { icons: { bank: { body: '' } } } })
    if (state.failImage) return route.abort()
    if (url.pathname.endsWith('.css')) return route.fulfill({ headers, contentType: 'text/css', body: iconImageCSS(url, url.pathname.startsWith('/twemoji') ? colored : mono) })
    return route.fulfill({ headers, contentType: 'image/svg+xml', body: url.pathname.startsWith('/twemoji/') ? colored : mono })
  })
  return state
}
async function openPicker(page: Page) {
  await page.getByRole('button', { name: '账户操作 日常银行卡', exact: true }).click()
  await page.getByRole('menuitem', { name: '编辑', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '编辑卡片', exact: true })
  await editor.getByRole('button', { name: /^选择图标，当前/ }).click()
  const picker = page.getByRole('dialog', { name: '选择图标', exact: true })
  await picker.getByRole('button', { name: '全部图标库', exact: true }).click()
  return { editor, picker }
}
async function setup(page: Page, theme: 'light' | 'dark') {
  const errors = await financeFixture(page, 'top', { clock: false })
  await page.addInitScript(() => {
    localStorage.setItem('theme', 'system')
    const ids = ['accounts', 'account-bank']
    localStorage.setItem('personal-ledger:workspace:%2Fapi%2Fv1:928:home', JSON.stringify({ version: 1, revision: 'iconify-test', value: {
      widgets: [{ id: 'accounts', kind: 'accounts', config: {}, sizes: { desktop: 'medium', mobile: 'medium' } }, { id: 'account-bank', kind: 'account', config: { accountId: 'bank' }, sizes: { desktop: 'small', mobile: 'small' } }], orders: { desktop: ids, mobile: ids },
    } }))
  })
  await page.emulateMedia({ colorScheme: theme })
  const account = { id: 'bank', name: '日常银行卡', type: 'bank_card', icon: 'landmark', color: '#007aff', initial_balance: 100, current_balance: 100, is_archived: false, debt_tracking_mode: 'legacy' }
  const writes: Record<string, unknown>[] = []
  await page.route(/\/api\/v1\/accounts(?:\/bank)?(?:\?|$)/, async route => {
    if (route.request().method() === 'PATCH') { const body = route.request().postDataJSON(); writes.push(body); Object.assign(account, body); return route.fulfill({ json: { code: 0, data: account } }) }
    if (route.request().method() !== 'GET') throw new Error('Unexpected account mutation')
    await route.fulfill({ json: { code: 0, data: new URL(route.request().url()).pathname.endsWith('/bank') ? account : { list: [account], total_assets: 100, total_liabilities: 0 } } })
  })
  return { errors, writes, account }
}

for (const size of [{ name: 'phone', width: 390, height: 844 }, { name: 'ipad', width: 834, height: 1194 }, { name: 'desktop', width: 1440, height: 900 }]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`full library selection roundtrips through card switcher and home ${size.name} ${theme}`, async ({ page }) => {
      await page.setViewportSize(size)
      const { errors, writes } = await setup(page, theme)
      const remote = await assets(page)
      await page.goto('/#/accounts?account_id=bank')
      const { editor, picker } = await openPicker(page)
      await picker.getByRole('searchbox', { name: '搜索图标', exact: true }).fill('银行卡')
      await picker.getByRole('button', { name: '搜索', exact: true }).click()
      const chosenId = theme === 'dark' ? 'twemoji:bank' : 'game-icons:pay-money'
      const choice = picker.getByRole('button', { name: chosenId, exact: true })
      await expect(choice.locator('.iconify-glyph')).toHaveAttribute('data-state', 'ready')
      expect(remote.queries).toEqual(['bank'])
      await expect(picker.getByRole('button', { name: 'twemoji:bank', exact: true }).locator('.iconify-glyph')).toHaveAttribute('data-palette', 'true')
      await picker.locator('summary').click()
      await expect(picker.getByRole('combobox', { name: '浏览图标库', exact: true })).toContainText('Game Icons')
      await expect(page.locator('.finance-dialog-enter-active')).toHaveCount(0)
      expect(await picker.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      await page.screenshot({ path: test.info().outputPath(`${size.name}-${theme}-library.png`) })
      await choice.click()
      await expect(picker).toHaveCount(0)
      await expect(editor.getByRole('button', { name: /^选择图标/ })).toBeFocused()
      await expect(editor.locator('.account-card-icon .iconify-glyph')).toHaveAttribute('data-state', 'ready')
      await editor.getByRole('button', { name: /^选择图标/ }).click()
      await expect(picker.getByRole('button', { name: '全部图标库', exact: true })).toHaveAttribute('aria-pressed', 'true')
      await expect(picker.locator('.library-results>button').first()).toHaveAttribute('aria-label', chosenId)
      await expect(picker.locator('.library-results>button').first()).toHaveAttribute('aria-pressed', 'true')
      await page.keyboard.press('Escape')
      await editor.getByRole('button', { name: '保存卡片', exact: true }).click()
      await expect(editor).toHaveCount(0)
      expect(writes).toHaveLength(1); expect(writes[0]?.icon).toBe(chosenId)
      await page.reload()
      const card = page.locator('.wallet-side .account-card-icon .iconify-glyph')
      await expect(card).toHaveAttribute('data-state', 'ready')
      if (theme === 'light') expect(await card.locator('.iconify-mask').evaluate(el => getComputedStyle(el).backgroundColor)).toBe(await card.evaluate(el => getComputedStyle(el).color))
      else { await expect(card).toHaveAttribute('data-palette', 'true'); await expect(card.locator('img')).toHaveCSS('opacity', '1'); await expect(card.locator('.iconify-mask')).toHaveCount(0) }
      await page.getByRole('button', { name: /^切换账户，当前/ }).click()
      const switcher = page.getByRole('dialog', { name: '切换账户', exact: true })
      await expect(switcher.locator('.choice-icon .iconify-glyph')).toHaveAttribute('data-state', 'ready')
      await page.keyboard.press('Escape')
      await page.goto('/#/')
      const home = page.locator('.home-widget-accounts .iconify-glyph')
      await expect(home).toHaveAttribute('data-state', 'ready')
      await expect(page.locator('.home-widget-account .iconify-glyph')).toHaveAttribute('data-state', 'ready')
      await page.emulateMedia({ colorScheme: theme === 'dark' ? 'light' : 'dark' })
      await expect.poll(() => page.locator('html').evaluate(el => el.classList.contains('dark'))).toBe(theme === 'light')
      if (theme === 'light') expect(await home.evaluate(el => getComputedStyle(el.querySelector('.iconify-mask')!).backgroundColor === getComputedStyle(el).color)).toBe(true)
      else await expect(home.locator('img')).toHaveCSS('opacity', '1')
      await page.screenshot({ path: test.info().outputPath(`${size.name}-${theme}-home.png`) })
      expect(errors).toEqual([])
    })
  }
}

test('directory search pagination empty retry and image fallback preserve the stored ID', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  const { account, errors, writes } = await setup(page, 'dark')
  account.icon = 'ph:bank'
  const remote = await assets(page); remote.failDirectory = true; remote.failImage = true
  await page.goto('/#/accounts?account_id=bank')
  await expect(page.locator('.wallet-side .account-card-icon .iconify-glyph')).toHaveAttribute('data-state', 'failed')
  await expect(page.locator('.wallet-side .account-card-icon .iconify-glyph svg')).toBeVisible()
  const { editor, picker } = await openPicker(page)
  await expect(picker.getByText(/图标库目录暂不可用/)).toBeVisible()
  remote.failDirectory = false; remote.failImage = false
  await picker.getByRole('button', { name: '重试图片', exact: true }).click()
  await expect(picker.locator('[data-icon="ph:bank"]')).toHaveAttribute('data-state', 'ready')
  await picker.getByRole('button', { name: '重试目录', exact: true }).click()
  await picker.locator('summary').click()
  await expect(picker.getByRole('combobox', { name: '浏览图标库' })).toContainText('Phosphor')
  await picker.getByRole('combobox', { name: '浏览图标库' }).selectOption('ph')
  await expect(picker.locator('.library-results>button')).toHaveCount(64)
  await picker.getByRole('button', { name: '加载更多图标', exact: true }).click()
  await expect(picker.locator('.library-results>button')).toHaveCount(70)
  remote.failSearch = true
  await picker.getByRole('searchbox').fill('钱包')
  await picker.getByRole('button', { name: '搜索', exact: true }).click()
  await expect(picker.getByRole('alert')).toContainText('图标加载失败')
  remote.failSearch = false
  await picker.getByRole('button', { name: '重试', exact: true }).click()
  await expect(picker.getByRole('button', { name: 'ph:bank', exact: true })).toBeVisible()
  await picker.getByRole('searchbox').fill('long')
  await picker.getByRole('button', { name: '搜索', exact: true }).click()
  await expect(picker.getByRole('button', { name: `ph:${'x'.repeat(99)}`, exact: true })).toBeDisabled()
  await picker.getByRole('searchbox').fill('unmatched')
  await picker.getByRole('button', { name: '搜索', exact: true }).click()
  await expect(picker.getByRole('status')).toContainText('没有匹配的图标')
  await picker.getByRole('button', { name: '返回常用图标', exact: true }).click()
  await expect(picker.getByRole('searchbox')).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(editor.getByRole('button', { name: /^选择图标/ })).toBeFocused()
  await editor.getByRole('button', { name: '取消', exact: true }).click()
  expect(writes).toEqual([]); expect(account.icon).toBe('ph:bank'); expect(errors).toEqual([])
})

test('inventory uses the same browser and keeps its explicit apply and color controls', async ({ page }) => {
  const errors = await financeFixture(page, 'top', { clock: false })
  await assets(page)
  await page.goto('/#/inventory')
  await page.getByRole('button', { name: '添加物品', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '添加物品', exact: true })
  await editor.getByRole('button', { name: '选择外观', exact: true }).click()
  const picker = page.getByRole('dialog', { name: '选择外观', exact: true })
  await picker.getByRole('searchbox').fill('银行卡')
  await picker.getByRole('button', { name: '搜索', exact: true }).click()
  await picker.getByRole('button', { name: 'twemoji:bank', exact: true }).click()
  await expect(picker).toBeVisible()
  await expect(picker.getByLabel('单色图标颜色')).toBeVisible()
  await picker.getByRole('button', { name: '使用此外观', exact: true }).click()
  await expect(picker).toHaveCount(0)
  await editor.getByRole('button', { name: '取消', exact: true }).click()
  expect(errors).toEqual([])
})

// Opt-in external-service smoke; deterministic regressions above never depend on the public API.
if (process.env.LEDGER_ICONIFY_LIVE === '1') {
  test('live Iconify directory and Chinese search render without ledger writes', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const { errors, writes } = await setup(page, 'dark')
    await page.goto('/#/accounts?account_id=bank')
    const { picker, editor } = await openPicker(page)
    await expect(picker.locator('summary')).not.toContainText('· 0 个')
    await picker.getByRole('searchbox').fill('银行卡')
    await picker.getByRole('button', { name: '搜索', exact: true }).click()
    const result = picker.getByRole('button', { name: 'mdi:bank', exact: true })
    await expect(result.locator('.iconify-glyph')).toHaveAttribute('data-state', 'ready')
    await expect.poll(() => picker.locator('.library-results .iconify-glyph').evaluateAll(els => els.slice(0, 6).map(el => el.getAttribute('data-state')))).toEqual(Array(6).fill('ready'))
    await page.screenshot({ path: test.info().outputPath('live-full-library-phone-dark.png') })
    await result.click()
    await expect(editor.locator('.account-card-icon .iconify-glyph')).toHaveAttribute('data-state', 'ready')
    await page.screenshot({ path: test.info().outputPath('live-card-phone-dark.png') })
    await editor.getByRole('button', { name: /^选择图标，当前/ }).click()
    await picker.getByRole('searchbox').fill('twemoji:bank')
    await picker.getByRole('button', { name: '搜索', exact: true }).click()
    await picker.getByRole('button', { name: 'twemoji:bank', exact: true }).click()
    await expect(editor.locator('.account-card-icon .iconify-glyph')).toHaveAttribute('data-palette', 'true')
    await expect(editor.locator('.account-card-icon .iconify-glyph img')).toHaveCSS('opacity', '1')
    await editor.getByRole('button', { name: '取消', exact: true }).click()
    expect(writes).toEqual([]); expect(errors).toEqual([])
  })
}
