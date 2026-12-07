import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
import { iconImageCSS } from './fixtures/iconImages'

const mono = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="black" d="M3 4h18v16H3z"/></svg>'
const longId = `ph:${'x'.repeat(48)}`
async function setup(page: Page, theme: string) {
  const errors = await financeFixture(page, 'top', { clock: false })
  await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
  const state = { fail: false, writes: [] as { method: string; path: string; body: any }[], queries: [] as string[] }
  const rows = {
    categories: [{ id: 'food', name: '餐饮', type: 'expense', icon: '🍽️', color: '#007aff', is_system: false, sort_order: 0 }],
    tags: [{ id: 'tag', user_id: 928, name: '报销', icon: '🏷️', color: '#007aff', is_system: false, used_count: 0, created_at: '2026-10-28T04:00:00Z', updated_at: '2026-10-28T04:00:00Z' }],
  }
  await page.route('https://api.iconify.design/**', async route => {
    const url = new URL(route.request().url()), headers = { 'access-control-allow-origin': '*' }
    if (url.pathname === '/collections') return route.fulfill({ headers, json: { ph: { name: 'Phosphor', total: 10, palette: false } } })
    if (url.pathname === '/search') {
      state.queries.push(url.searchParams.get('query')!)
      return route.fulfill({ headers, json: { icons: ['ph:bowl-food', 'ph:tag', longId] } })
    }
    if (url.pathname.endsWith('.css')) return route.fulfill({ headers, contentType: 'text/css', body: iconImageCSS(url, mono) })
    return route.fulfill({ headers, contentType: 'image/svg+xml', body: mono })
  })
  await page.route(/\/api\/v1\/(categories|tags)(?:\/[^/?]+)?(?:\?|$)/, async route => {
    const path = new URL(route.request().url()).pathname, kind = path.split('/')[3] as keyof typeof rows
    const method = route.request().method()
    if (method === 'GET') return route.fulfill({ json: { code: 0, data: kind === 'categories' ? { list: rows.categories } : rows.tags } })
    if (!['POST', 'PUT'].includes(method)) throw Error('Unexpected mutation')
    const body = route.request().postDataJSON(); state.writes.push({ method, path, body })
    if (state.fail) return route.fulfill({ status: 503, json: { code: 1, message: '模拟图标保存失败' } })
    const saved = method === 'POST'
      ? { ...rows[kind][0], ...body, id: 'created' }
      : Object.assign(rows[kind].find(row => path.endsWith('/' + row.id))!, body)
    if (method === 'POST') (rows[kind] as any[]).push(saved)
    await route.fulfill({ json: { code: 0, data: saved } })
  })
  return { errors, state, rows }
}

const sizes = [{ name: 'phone', width: 390, height: 844 }, { name: 'ipad', width: 834, height: 1194 }, { name: 'desktop', width: 1440, height: 900 }]
for (const size of sizes) for (const theme of ['light', 'dark']) for (const kind of ['categories', 'tags'] as const) {
  test(`${kind} full library create edit retry and cancel ${size.name} ${theme}`, async ({ page }) => {
    await page.setViewportSize(size)
    const { errors, state } = await setup(page, theme)
    const category = kind === 'categories', title = category ? '分类' : '标签', chosen = category ? 'ph:bowl-food' : 'ph:tag'
    await page.goto('/#/' + kind)
    const add = page.getByRole('button', { name: `添加${title}`, exact: true }); await add.click()
    const editor = page.getByRole('dialog', { name: category ? '添加分类' : '创建标签', exact: true })
    await editor.getByRole('textbox', { name: category ? '分类名称' : '名称', exact: true }).fill('图标演示')
    await expect(editor.locator('input[name=icon]')).toHaveCount(0)
    const trigger = editor.getByRole('button', { name: `选择${title}图标`, exact: true })
    await trigger.click()
    const picker = page.getByRole('dialog', { name: '选择图标', exact: true })
    await picker.getByRole('button', { name: '全部图标库', exact: true }).click()
    await picker.getByRole('searchbox').fill(category ? '餐饮' : '报销')
    await picker.getByRole('button', { name: '搜索', exact: true }).click()
    await expect(picker.getByRole('button', { name: longId, exact: true })).toBeDisabled()
    const choice = picker.getByRole('button', { name: chosen, exact: true })
    await expect(choice.locator('.iconify-glyph')).toHaveAttribute('data-state', 'ready')
    expect(state.queries).toEqual([category ? 'food' : 'receipt'])
    await expect(page.locator('.finance-dialog-enter-active')).toHaveCount(0)
    expect(await picker.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: test.info().outputPath(`${kind}-${size.name}-${theme}.png`) })
    await choice.click(); await expect(picker).toHaveCount(0); await expect(trigger).toBeFocused()
    await trigger.click()
    await expect(picker.locator('.library-results>button').first()).toHaveAttribute('aria-label', chosen)
    await page.keyboard.press('Escape'); await expect(trigger).toBeFocused()
    expect(await editor.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: test.info().outputPath(`${kind}-${size.name}-${theme}-editor.png`) })
    await editor.getByRole('button', { name: category ? '保存' : '保存标签', exact: true }).click()
    await expect(editor).toHaveCount(0); expect(state.writes[0]?.body.icon).toBe(chosen)
    await page.reload()
    await expect(page.locator(`[data-icon="${chosen}"]`)).toHaveAttribute('data-state', 'ready')
    const edit = page.getByRole('button', { name: `编辑${title} 图标演示`, exact: true }); await edit.click()
    const editDialog = page.getByRole('dialog', { name: `编辑${title}`, exact: true })
    state.fail = true
    await editDialog.getByRole('button', { name: category ? '保存' : '保存标签', exact: true }).click()
    await expect(page.getByText('模拟图标保存失败', { exact: true })).toBeVisible()
    await expect(editDialog.locator(`[data-icon="${chosen}"]`)).toHaveAttribute('data-state', 'ready')
    state.fail = false
    await editDialog.getByRole('button', { name: category ? '保存' : '保存标签', exact: true }).click()
    await expect(editDialog).toHaveCount(0)
    expect(state.writes[1]?.body).toEqual(state.writes[2]?.body)
    await edit.click()
    await editDialog.getByRole('button', { name: `选择${title}图标`, exact: true }).click()
    await picker.getByRole('button', { name: '常用', exact: true }).click()
    await picker.getByRole('button', { name: category ? '使用餐饮图标' : '使用标签图标', exact: true }).click()
    await editDialog.getByRole('button', { name: `选择${title}图标`, exact: true }).click()
    await picker.getByRole('button', { name: '表情', exact: true }).click()
    await picker.getByRole('searchbox').fill('美容')
    await picker.getByRole('button', { name: '使用🪮图标', exact: true }).click()
    await expect(editDialog.getByRole('button', { name: `选择${title}图标`, exact: true })).toContainText('🪮')
    await page.keyboard.press('Escape')
    await expect(editDialog).toHaveCount(0); expect(state.writes).toHaveLength(3)
    await expect(page.locator(`[data-icon="${chosen}"]`)).toHaveAttribute('data-state', 'ready')
    expect(errors).toEqual([])
  })
}

// Optional public-service check; normal regression is deterministic and never needs a live ledger.
if (process.env.LEDGER_ICONIFY_LIVE === '1') {
  for (const [index, size] of sizes.entries()) test(`live shared icon picker ${size.name}`, async ({ page }) => {
    await page.setViewportSize(size)
    const errors = await financeFixture(page, 'top', { clock: false })
    const category = index !== 1, title = category ? '分类' : '标签'
    await page.addInitScript(theme => localStorage.setItem('theme', theme), index === 0 ? 'dark' : 'light')
    await page.goto(category ? '/#/categories' : '/#/tags')
    await page.getByRole('button', { name: `添加${title}`, exact: true }).click()
    const editor = page.getByRole('dialog', { name: category ? '添加分类' : '创建标签', exact: true })
    await editor.getByRole('textbox', { name: category ? '分类名称' : '名称', exact: true }).fill(category ? '餐饮' : '报销')
    const trigger = editor.getByRole('button', { name: `选择${title}图标`, exact: true })
    await trigger.click()
    const picker = page.getByRole('dialog', { name: '选择图标', exact: true })
    await picker.getByRole('button', { name: '全部图标库', exact: true }).click()
    await expect(picker.locator('summary')).not.toContainText('· 0 个')
    await picker.getByRole('searchbox').fill(category ? '餐饮' : '报销')
    await picker.getByRole('button', { name: '搜索', exact: true }).click()
    await expect.poll(() => picker.locator('.library-results .iconify-glyph').evaluateAll(els => els.slice(0, 6).map(el => el.getAttribute('data-state')))).toEqual(Array(6).fill('ready'))
    await page.screenshot({ path: test.info().outputPath(`live-${size.name}-library.png`) })
    await picker.locator('.library-results>button').first().click()
    await expect(trigger.locator('.iconify-glyph')).toHaveAttribute('data-state', 'ready')
    await page.screenshot({ path: test.info().outputPath(`live-${size.name}-editor.png`) })
    await page.keyboard.press('Escape')
    await expect(editor).toHaveCount(0)
    expect(errors).toEqual([])
  })
}
