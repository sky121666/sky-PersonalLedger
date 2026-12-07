import { expect, test, type Locator, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
import { iconImageCSS } from './fixtures/iconImages'

const categories = [
  { id: 'food', name: '餐饮', icon: 'mdi:food' },
  { id: 'travel', name: '交通', icon: 'twemoji:automobile' },
  { id: 'health', name: '医疗', icon: '🩼' },
  { id: 'star', name: '星标', icon: '★' },
].map(c => ({ ...c, color: '#007aff', type: 'expense', is_system: false, sort_order: 0 }))
const tags = categories.map(c => ({
  ...c, user_id: 928, name: `${c.name}标签`, used_count: 1,
  created_at: '2026-10-28T04:00:00Z', updated_at: '2026-10-28T04:00:00Z',
}))
const mono = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="black" d="M2 4h20v16H2z"/></svg>'
const colorful = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#ef4147" d="M2 4h10v16H2z"/><path fill="#26935f" d="M12 4h10v16H12z"/></svg>'

async function fixture(page: Page, theme: string) {
  const errors = await financeFixture(page, 'top', { clock: false })
  await page.addInitScript(theme => {
    localStorage.setItem('theme', theme)
    localStorage.setItem('personal-ledger:workspace:%2Fapi%2Fv1:928:home', JSON.stringify({ version: 1, revision: 'finance-icons', value: {
      widgets: [{ id: 'transactions', kind: 'transactions', config: {}, sizes: { desktop: 'large', mobile: 'large' } }],
      orders: { desktop: ['transactions'], mobile: ['transactions'] },
    } }))
  }, theme)
  const state = { failImages: false }
  if (process.env.LEDGER_FINANCE_ICONS_LIVE !== '1') await page.route('https://api.iconify.design/**', route => {
    const url = new URL(route.request().url()), headers = { 'access-control-allow-origin': '*' }
    if (url.pathname === '/collections') return route.fulfill({ headers, json: { mdi: { palette: false }, twemoji: { palette: true } } })
    if (state.failImages) return route.abort()
    return route.fulfill({ headers, contentType: 'text/css', body: iconImageCSS(url, url.pathname.startsWith('/twemoji') ? colorful : mono) })
  })
  const account = { id: 'bank', name: '日常银行卡', type: 'bank_card', icon: 'landmark', current_balance: 8800 }
  const transactions = categories.map((category, i) => ({ id: `tx-${i}`, type: 'expense', amount: 100, account_id: account.id, account, category_id: category.id, category,
    transaction_date: '2026-10-28T12:00:00+08:00', tags: JSON.stringify([tags[i]!.name]), remark: `${category.name}图标验证`, source: 'manual', attachments: '', edit_version: `fixture-icon-version-${i}` }))
  await page.route(/\/api\/v1\/(categories|tags|transactions|statistics\/categories|budgets)(?:\/[^?]+)?(?:\?|$)/, route => {
    if (route.request().method() !== 'GET') throw Error('Icon display suite must not write ledger data')
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '')
    const data = path === '/categories' ? { list: categories } : path === '/tags' ? tags
      : path === '/transactions' ? { list: transactions, total: transactions.length, page: 1, page_size: 20 }
      : path.startsWith('/transactions/') ? transactions.find(t => path.endsWith('/' + t.id))
      : path === '/statistics/categories' ? { total: 400, items: categories.map(c => ({ category_id: c.id, category_name: c.name, icon: c.icon, color: c.color, amount: 100, percentage: 25, count: 1 })) }
      : path === '/budgets' ? { total_budget: null, member_budgets: [], category_budgets: categories.map(c => ({ id: `budget-${c.id}`, category_id: c.id, category_name: c.name, amount: 500, spent: 100, remaining: 400, percentage: 20, alert_threshold: 80 })) }
      : null
    if (data === null || data === undefined) return route.fallback()
    return route.fulfill({ json: { code: 0, data } })
  })
  return { errors, state }
}

for (const size of [{ name: 'phone', width: 390, height: 844 }, { name: 'ipad', width: 834, height: 1194 }, { name: 'desktop', width: 1440, height: 900 }]) {
  test(`stored category and tag selection survives dialog theme changes ${size.name}`, async ({ page }, info) => {
    await page.setViewportSize(size)
    const { errors } = await fixture(page, 'system')
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/#/transactions')
    await page.getByRole('button', { name: '查看交易 交通图标验证', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '编辑交易', exact: true })
    const category = dialog.getByRole('button', { name: '选择交通分类', exact: true })
    const tag = dialog.getByRole('button', { name: '交通标签', exact: true })
    for (const button of [category, tag]) {
      await iconVisible(button, 'twemoji:automobile')
      await expect(button).toHaveAttribute('aria-pressed', 'true')
    }
    const remark = dialog.getByRole('textbox', { name: '备注', exact: true })
    await remark.fill('未保存的图标回显草稿'); await remark.focus()
    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(() => page.locator('html').evaluate(el => el.classList.contains('dark'))).toBe(false)
    await expect(remark).toHaveValue('未保存的图标回显草稿'); await expect(remark).toBeFocused()
    for (const button of [category, tag]) {
      await iconVisible(button, 'twemoji:automobile')
      await expect(button).toHaveAttribute('aria-pressed', 'true')
    }
    await page.screenshot({ path: info.outputPath('stored-icons-light.png') })
    await dialog.getByRole('button', { name: '关闭交易表单', exact: true }).click()
    await page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true }).getByRole('button', { name: '放弃修改', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await page.getByRole('button', { name: '查看交易 交通图标验证', exact: true }).click()
    await expect(remark).toHaveValue('交通图标验证')
    await expect(tag).toHaveAttribute('aria-pressed', 'true')
    await dialog.getByRole('button', { name: '关闭交易表单', exact: true }).click()
    expect(errors).toEqual([])
  })
}

async function iconVisible(container: Locator, icon: string) {
  if (icon.includes(':')) {
    const glyph = container.locator(`.iconify-glyph[data-icon="${icon}"]`)
    await expect(glyph).toHaveAttribute('data-state', 'ready')
    if (icon.startsWith('twemoji:')) {
      await expect(glyph).toHaveAttribute('data-palette', 'true')
      await expect(glyph.locator('img')).toHaveCSS('opacity', '1')
    } else {
      await expect(glyph.locator('.iconify-mask')).toBeVisible()
      expect(await glyph.evaluate(el => getComputedStyle(el.querySelector('.iconify-mask')!).backgroundColor === getComputedStyle(el).color)).toBe(true)
    }
  } else await expect(container).toContainText(icon)
}

for (const size of [{ name: 'phone', width: 390, height: 844 }, { name: 'ipad', width: 834, height: 1194 }, { name: 'desktop', width: 1440, height: 900 }]) for (const theme of ['light', 'dark']) {
  test(`category and tag icons across entry filters transactions statistics budgets and home ${size.name} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize(size)
    const { errors } = await fixture(page, theme)
    await page.goto('/#/transactions')
    for (const c of categories) await iconVisible(page.getByRole('button', { name: `查看交易 ${c.name}图标验证`, exact: true }), c.icon)
    await page.getByRole('button', { name: '记一笔', exact: true }).click()
    const entry = page.getByRole('dialog', { name: '新增交易', exact: true })
    for (const c of categories) {
      const button = entry.getByRole('button', { name: `选择${c.name}分类`, exact: true }); await iconVisible(button, c.icon); await button.click()
      await expect(button).toHaveAttribute('aria-pressed', 'true')
    }
    for (const tag of tags) {
      const button = entry.getByRole('button', { name: tag.name, exact: true }); await iconVisible(button, tag.icon); await button.click()
      await expect(button).toHaveAttribute('aria-pressed', 'true')
    }
    await page.screenshot({ path: info.outputPath('entry.png') })
    await entry.getByRole('button', { name: '关闭交易表单', exact: true }).click()
    await page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true }).getByRole('button', { name: '放弃修改', exact: true }).click()
    await expect(entry).toHaveCount(0)
    await page.getByRole('button', { name: '筛选明细', exact: true }).click()
    const filter = page.getByRole('dialog', { name: '筛选明细', exact: true })
    for (const kind of ['分类', '标签']) {
      await filter.getByRole('button', { name: kind, exact: true }).click()
      for (const c of categories) await iconVisible(filter.getByRole('option', { name: kind === '分类' ? `${c.name} 支出` : `${c.name}标签`, exact: true }), c.icon)
      await filter.getByRole('option', { name: kind === '分类' ? '餐饮 支出' : '餐饮标签', exact: true }).click()
      await iconVisible(filter.getByRole('button', { name: kind, exact: true }), 'mdi:food')
    }
    await expect(page.locator('.finance-menu-leave-active')).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('filters.png') })
    await page.keyboard.press('Escape')
    for (const path of ['statistics', 'budgets', '']) {
      await page.goto('/#/' + path)
      for (const c of categories) {
        const row = path === 'statistics' ? page.getByRole('link', { name: `查看${c.name}支出明细`, exact: true })
          : path === 'budgets' ? page.locator('.budget-row').filter({ has: page.getByRole('button', { name: `编辑${c.name}预算`, exact: true }) })
          : page.locator('.home-widget-transactions').getByRole('button', { name: `查看交易 ${c.name}图标验证`, exact: true })
        await iconVisible(row, c.icon)
      }
      expect(await page.locator('html').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      await page.screenshot({ path: info.outputPath(`${path || 'home'}.png`) })
    }
    expect(errors).toEqual([])
  })
}
