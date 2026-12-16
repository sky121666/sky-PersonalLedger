import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
import { THEME_IDS } from '../src/design-system/themes/contract'

const categories = [
  { id: 'food', name: '餐饮', icon: 'utensils', color: '#e88831', amount: 1680, count: 12 },
  { id: 'travel', name: '交通', icon: 'car', color: '#4686d9', amount: 1050, count: 7 },
  { id: 'shopping', name: '购物', icon: 'shopping-bag', color: '#a469c4', amount: 840, count: 5 },
  { id: 'home', name: '居家', icon: 'house', color: '#2d9e8f', amount: 630, count: 3 },
]
async function setup(page: Page, extraCategories = false) {
  const errors = await financeFixture(page)
  const account = { id: 'bank', name: '日常银行卡', type: 'bank_card' }
  const transactions = categories.slice(0, 3).map((category, i) => ({
    id: category.id, category_id: category.id, category: { ...category, type: 'expense' },
    type: 'expense', account_id: account.id, account, amount: [36, 12, 128][i],
    remark: ['午餐', '地铁', '日用品'][i], tags: '[]', attachments: '', source: 'manual',
    transaction_date: '2026-10-28T' + ['12:30', '08:15', '07:30'][i] + ':00+08:00',
  }))
  const trends: string[] = []
  const filters: URLSearchParams[] = []
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url())
    if (route.request().method() !== 'GET') return route.fallback()
    const params = url.searchParams
    let data
    switch (url.pathname.replace('/api/v1', '')) {
      case '/statistics/overview':
        data = { income: 10000, expense: 4200, balance: 5800, transaction_count: 28, daily_average: 150 }
        break
      case '/budgets/summary':
        data = { total_amount: 6000, total_spent: 4200, percentage: 70, alert_threshold: 85, days_remaining: 4, daily_available: 450, over_budget_categories: [] }
        break
      case '/statistics/categories':
        data = { total: 4200, items: (extraCategories ? [
          ...categories.slice(0, 3), { ...categories[3]!, amount: 600 },
          { ...categories[0]!, id: 'health', name: '医疗', amount: 25.8 },
          { ...categories[1]!, id: '', name: '未分类', amount: 4.2 },
        ] : categories).map(c => ({ category_id: c.id, category_name: c.name, icon: c.icon, color: c.color, count: c.count, amount: c.amount, percentage: c.amount / 42 })) }
        break
      case '/statistics/trend': {
        const month = params.get('month')!
        trends.push(month)
        data = { items: [96, 80, 245, 330, 105, 68, 176].map((expense, i) => ({ date: month + '-' + (22 + i), income: 0, expense, balance: -expense })) }
        break
      }
      case '/transactions': {
        if (params.has('scope')) filters.push(params)
        const list = transactions.filter(row => !params.has('category_id') || params.get('category_id') === row.category_id)
        data = { list, total: list.length, page: 1, page_size: 20, summary: { income: 0, expense: 176, net: -176 } }
        break
      }
      default: return route.fallback()
    }
    await route.fulfill({ json: { code: 0, data } })
  })
  await page.goto('/#/')
  const card = page.getByRole('article', { name: '支出去向', exact: true })
  await expect(card.getByRole('link')).toHaveCount(4)
  await expect(page.locator('.transaction-row')).toHaveCount(3)
  await expect(card.getByRole('link').first()).toContainText('1,680.00')
  expect(trends).toEqual([])
  return { card, errors, trends, filters }
}

test('切换桌面导航和手机底栏时保留首页读数和唯一记账入口', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 1024 })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const { errors } = await setup(page)
  const add = page.getByRole('button', { name: '记一笔', exact: true })
  const flow = page.locator('.home-widget-flow .cash-metric strong')
  await page.getByRole('button', { name: '切换到顶部导航', exact: true }).click()
  await expect(page.locator('.workspace-header')).toBeVisible()
  const brand = await page.locator('.workspace-header .workspace-brand').boundingBox()
  const heading = await page.locator('.home-heading').boundingBox()
  expect(brand!.x).toBeCloseTo(heading!.x, 0)
  const addBox = await add.boundingBox()
  expect(addBox!.x + addBox!.width).toBeCloseTo(heading!.x + heading!.width, 0)
  await expect(add).toHaveCount(1)
  await expect(flow).toHaveText(['+10,000.00', '−4,200.00'])
  await expect(page.locator('.saving-rate circle').last()).toHaveAttribute('stroke-dasharray', '58 100')
  await page.screenshot({ path: info.outputPath('home-top-wide.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.workspace-header')).toHaveCount(0)
  await expect(add).toHaveCount(1)
  await expect(flow).toHaveText(['+10,000.00', '−4,200.00'])
  await page.getByRole('button', { name: '隐藏首页金额' }).click()
  await expect(flow).toHaveText(['****', '****'])
  await expect(page.locator('.saving-rate')).toHaveCount(0)
  expect(errors).toEqual([])
})

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`手机再点首页回到顶部且保留隐私选择 ${reducedMotion}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 650 })
    await page.emulateMedia({ reducedMotion })
    const { errors } = await setup(page)
    await page.getByRole('button', { name: '隐藏首页金额' }).click()
    const content = page.locator('main.workspace-content')
    const nav = page.locator('.workspace-mobile-nav')
    const dock = await nav.boundingBox()
    await content.evaluate(el => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }))
    expect(await content.evaluate(el => el.scrollTop)).toBeGreaterThan(100)
    const before = page.url()
    await nav.getByRole('button', { name: '首页', exact: true }).click()
    await expect.poll(() => content.evaluate(el => el.scrollTop)).toBe(0)
    await expect(page.getByRole('button', { name: '显示首页金额' })).toBeVisible()
    expect(await nav.boundingBox()).toEqual(dock)
    expect(page.url()).toBe(before)
    expect(errors).toEqual([])
  })
}

const customSchemes = [
  { themeId: 'mist-blue', custom: { version: 1, enabled: true, primary: '#4743b1', card: '#322577', income: '#007864', expense: '#b13f5e' } },
  { themeId: 'smoky-rose', custom: { version: 1, enabled: true, primary: '#843b55', card: '#652039', income: '#006b64', expense: '#a34417' } },
]
for (const { themeId, custom } of [...THEME_IDS.map(themeId => ({ themeId, custom: undefined })), ...customSchemes]) {
  test('手机收支卡和底栏使用同一套外观 ' + themeId + (custom ? ' 自选色' : ''), async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.addInitScript(value => localStorage.setItem('personal-ledger:appearance:v1', JSON.stringify({
      version: 1, revision: 'palette-review', value,
    })), { themeId, custom, mode: 'system' })
    const { errors } = await setup(page)
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      const root = page.locator('html')
      await expect(root).toHaveAttribute('data-ledger-theme', themeId)
      await expect(root).toHaveAttribute('data-ledger-scheme', scheme)
      if (custom && scheme === 'light') {
        expect(await root.evaluate(el => el.style.getPropertyValue('--ledger-action'))).toBe(custom.primary)
      }
      const colors = await root.evaluate(el => {
        const style = getComputedStyle(el)
        const probe = document.createElement('span')
        document.body.append(probe)
        const resolved = (role: string) => {
          probe.style.color = style.getPropertyValue('--ledger-' + role).trim()
          return getComputedStyle(probe).color
        }
        const result = {
          income: resolved('flow-income'), expense: resolved('flow-expense'),
          highlight: resolved('flow-highlight'), action: resolved('action'),
        }
        probe.remove()
        return result
      })
      const flow = page.locator('.home-widget-flow')
      await expect(flow.locator('.flow-income strong')).toHaveCSS('color', colors.income)
      await expect(flow.locator('.flow-expense strong')).toHaveCSS('color', colors.expense)
      await expect(flow.locator('.saving-rate svg')).toHaveCSS('color', colors.highlight)
      await expect(page.locator('.workspace-mobile-nav .workspace-quick-add')).toHaveCSS('background-color', colors.action)
      await page.screenshot({ path: info.outputPath(themeId + '-' + scheme + '-web.png'), animations: 'disabled' })
    }
    expect(errors).toEqual([])
  })
}

test('零收支不显示正负号和结余率', async ({ page }) => {
  const errors = await financeFixture(page)
  await page.route('**/api/v1/statistics/overview*', route => route.fulfill({
    json: { code: 0, data: { income: 0, expense: 0, balance: 0, transaction_count: 0, daily_average: 0 } },
  }))
  await page.goto('/#/')
  await expect(page.locator('.home-widget-flow .cash-metric strong')).toHaveText(['0.00', '0.00'])
  await expect(page.locator('.home-widget-flow')).not.toContainText('结余率')
  expect(errors).toEqual([])
})

for (const width of [320, 390, 1440]) {
  test('支出去向在明暗主题可读，切换周视图才读趋势，隐藏金额同步隐藏图形 ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 1440 ? 1024 : 890 })
    const { card, trends, errors } = await setup(page)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', colorScheme)
      await expect(page.locator('.home-widget-budget')).toContainText('1,800.00')
      expect(await card.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      const tracks = await card.locator('.track').evaluateAll(els => els.map(el => el.getBoundingClientRect().width))
      expect(tracks).toHaveLength(4)
      expect(Math.min(...tracks)).toBeGreaterThan(40)
      expect(Math.max(...tracks) - Math.min(...tracks)).toBeLessThan(1)
      const head = card.locator('.home-widget-header')
      expect(await head.evaluate(el => {
        const centers = [...el.children].map(child => {
          const bounds = child.getBoundingClientRect()
          return bounds.top + bounds.height / 2
        })
        return Math.max(...centers) - Math.min(...centers)
      })).toBeLessThan(2)
      await page.screenshot({ path: info.outputPath('home-' + width + '-' + colorScheme + '.png'), animations: 'disabled' })
    }
    await card.getByRole('button', { name: '近 7 天' }).click()
    await expect(card.getByRole('link', { name: /2026-10-\d+ 支出/ })).toHaveCount(7)
    await expect(card.getByRole('link', { name: /近 7 天合计/ })).toContainText('1,100.00')
    expect(trends).toEqual(['2026-10'])
    await expect(card.locator('.highest')).toHaveCount(1)
    await expect(card.locator('.peak')).toHaveText('330')
    expect(await card.locator('.peak').evaluate(el => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return range.getClientRects().length
    })).toBe(1)
    await card.screenshot({ path: info.outputPath('week-' + width + '.png'), animations: 'disabled' })
    await page.getByRole('button', { name: '隐藏首页金额' }).click()
    await expect(card).toContainText('****')
    await expect(card.getByRole('link')).toHaveCount(0)
    await expect(page.locator('.home-widget-flow')).not.toContainText('结余率')
    await expect(page.locator('.home-widget-flow a')).toHaveCount(0)
    await expect(page.locator('.home-widget-budget [role="progressbar"]')).toHaveCount(0)
    expect(errors).toEqual([])
  })
}

test('本月收支与周合计使用完整统计口径，剩余分类可继续查账', async ({ page }) => {
  const { card, errors, filters } = await setup(page, true)
  const flow = page.locator('.home-widget-flow')
  await expect(flow).toContainText('结余率 58%')
  const back = page.getByRole('button', { name: '返回首页', exact: true })
  for (const type of ['income', 'expense']) {
    await flow.locator('.flow-' + type).click()
    await expect(back).toBeVisible()
    await expect.poll(() => filters[filters.length - 1]?.get('type')).toBe(type)
    const query = Object.fromEntries(filters[filters.length - 1]!)
    expect(query).toMatchObject({ scope: 'statistics', start_date: '2026-10-01', end_date: '2026-10-31', with_summary: 'true' })
    expect(query).not.toHaveProperty('uncategorized')
    expect(query).not.toHaveProperty('category_id')
    await back.click()
  }
  await card.getByRole('button', { name: /其余 2 类.*30.00/ }).click()
  await card.getByRole('link', { name: /未分类/ }).click()
  await expect.poll(() => filters[filters.length - 1]?.get('uncategorized')).toBe('true')
  await back.click()
  await card.getByRole('button', { name: '近 7 天' }).click()
  await card.getByRole('link', { name: /近 7 天合计/ }).click()
  await expect.poll(() => filters[filters.length - 1]?.get('start_date')).toBe('2026-10-22')
  expect(Object.fromEntries(filters[filters.length - 1]!)).toMatchObject({ scope: 'statistics', end_date: '2026-10-28', type: 'expense' })
  expect(errors).toEqual([])
})

test('按分类和日期打开支出明细，覆盖当月范围与单日范围', async ({ page }) => {
  const { card, errors, filters } = await setup(page)
  await card.getByRole('link', { name: /餐饮/ }).click()
  const back = page.getByRole('button', { name: '返回首页', exact: true })
  await expect(back).toBeVisible()
  await expect.poll(() => filters[filters.length - 1]?.get('category_id')).toBe('food')
  expect(Object.fromEntries(filters[filters.length - 1]!)).toMatchObject({
    start_date: '2026-10-01', end_date: '2026-10-31', type: 'expense', scope: 'statistics', with_summary: 'true',
  })
  await back.click()
  await card.getByRole('button', { name: '近 7 天' }).click()
  await card.getByRole('link', { name: /2026-10-28 支出/ }).click()
  await expect(back).toBeVisible()
  await expect.poll(() => filters[filters.length - 1]?.get('start_date')).toBe('2026-10-28')
  expect(Object.fromEntries(filters[filters.length - 1]!)).toMatchObject({
    end_date: '2026-10-28', type: 'expense', scope: 'statistics', with_summary: 'true',
  })
  expect(filters[filters.length - 1]?.has('category_id')).toBe(false)
  await back.click()
  await expect(card).toBeVisible()
  expect(errors).toEqual([])
})
