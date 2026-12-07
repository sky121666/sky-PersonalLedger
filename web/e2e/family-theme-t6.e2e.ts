import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'
import { THEME_IDS } from '../src/design-system/themes/contract'

test.use({ baseURL: process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550', serviceWorkers: 'block', viewport: { width: 320, height: 850 } })

const longName = '家庭成员LongName'.repeat(6)
const member = { id: 'member', name: longName, relationship: '家庭关系'.repeat(12), avatar: '', color: '#00FF00', sort_order: 0, is_enabled: true, is_default: true }
const categoryName = '家庭日常分类Category'.repeat(5)
const expense = 123456789012.34
const statistics = { month: '2026-10', total_expense: expense + 100, members: [{ member_id: member.id, name: member.name, relationship: member.relationship, color: member.color, expense_total: expense, count: 8, categories: [{ category_id: 'food', name: categoryName, color: '#FFFF00', amount: expense, count: 8 }] }] }
function deferred() {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
async function setup(page: Page) {
  const errors = await financeFixture(page, 'top', { contextRoutes: true, clock: false })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const writes: { method: string; path: string; body: Record<string, unknown> }[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/v1/') && request.method() !== 'GET' && path !== '/api/v1/auth/refresh') {
      writes.push({ method: request.method(), path, body: request.postDataJSON() })
    }
  })
  await page.context().route('**/api/v1/family/**', async route => {
    if (route.request().method() !== 'GET') return route.fallback()
    const path = new URL(route.request().url()).pathname
    if (!['/api/v1/family/members', '/api/v1/family/summary', '/api/v1/family/statistics'].includes(path)) return route.fallback()
    await route.fulfill({ json: { code: 0, data: path.endsWith('/members') ? [member] : { ...statistics, month: new URL(route.request().url()).searchParams.get('month') } } })
  })
  await page.context().route(url => url.pathname === '/api/v1/budgets', async route => {
    if (route.request().method() !== 'GET') return route.fallback()
    await route.fulfill({ json: { code: 0, data: {
      total_budget: null, category_budgets: [],
      member_budgets: [{ id: 'member-budget', member_id: member.id, member_name: longName, category_id: null, amount: 200000000000, spent: expense, remaining: 76543210987.66, percentage: 62, period: 'monthly', alert_threshold: 80, is_active: true, scope_basis: 'current_settings_trial', latest_revision: 0 }],
      metadata: { contract_version: 1, month: '2026-10', current_month: '2026-10', next_month: '2026-11', month_timezone: 'Asia/Shanghai', month_utc_offset_seconds: 28800, month_timezone_basis: 'server_local', unknown_scope_count: 0 },
    } } })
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
async function storage(page: Page) { return page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } })) }
async function fullTextFits(locator: Locator) {
  const geometry = await locator.evaluate(element => {
    const box = element.getBoundingClientRect(), range = document.createRange()
    range.selectNodeContents(element)
    const text = range.getBoundingClientRect()
    return { clipped: text.left < box.left - 1 || text.right > box.right + 1 || text.bottom > box.bottom + 1, overflow: element.scrollWidth - element.clientWidth }
  })
  expect(geometry).toEqual({ clipped: false, overflow: 0 })
}
async function fits(page: Page, locator: Locator) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  expect(await locator.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  const box = (await locator.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(-1)
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1)
}
async function contrast(locator: Locator) {
  return locator.evaluate(element => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (color: string) => {
      canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1)
      return [...canvas.getImageData(0, 0, 1, 1).data]
    }
    const composite = (front: number[], back: number[]) => back.map((channel, i) => front[i]! * front[3]! / 255 + channel * (1 - front[3]! / 255))
    const luminance = (color: number[]) => color.map(c => c / 255 <= .04045 ? c / 255 / 12.92 : ((c / 255 + .055) / 1.055) ** 2.4).reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i]!, 0)
    const layers: number[][] = []
    for (let node: Element | null = element; node; node = node.parentElement) layers.unshift(rgba(getComputedStyle(node).backgroundColor))
    const background = layers.reduce((back, front) => composite(front, back), [255, 255, 255])
    const a = luminance(composite(rgba(getComputedStyle(element).color), background)), b = luminance(background)
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
  })
}
async function openEditor(page: Page) {
  const row = page.locator('.family-member-button').first()
  await row.press('Enter')
  const trigger = page.getByRole('button', { name: `编辑成员 ${longName}`, exact: true })
  await trigger.press('Enter')
  const dialog = page.getByRole('dialog', { name: '编辑成员', exact: true })
  await expect(dialog).toBeVisible()
  return { dialog, trigger }
}

test('校验定位字段且不提交空白姓名', async ({ page }) => {
  const audit = await setup(page)
  await page.goto('/#/family?month=2026-10')
  const { dialog } = await openEditor(page)
  const name = dialog.getByLabel('成员名称', { exact: true })
  await name.fill('   ')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(name).toBeFocused()
  await expect(dialog.getByRole('alert')).toContainText('请输入成员名称')
  await expect(page.locator('.ledger-toast')).toHaveCount(0)
  expect(audit.writes).toEqual([])
  expect(audit.errors).toEqual([])
})

test('保存失败保留输入并可重试，旧色不因显示映射回写', async ({ page }, info) => {
  const audit = await setup(page)
  let attempts = 0
  await page.context().route('**/api/v1/family/members/member', async route => {
    if (route.request().method() !== 'PUT') return route.fallback()
    attempts++
    await route.fulfill(attempts === 1 ? { status: 503, json: { code: 500, message: '成员暂时无法保存' } } : { json: { code: 0, data: { ...member, ...route.request().postDataJSON() } } })
  })
  await page.goto('/#/family?month=2026-10')
  const { dialog, trigger } = await openEditor(page)
  await dialog.getByLabel('成员名称', { exact: true }).fill('保留的改名')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('成员暂时无法保存')
  await expect(dialog.getByRole('alert')).toBeFocused()
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    await expect(dialog.getByLabel('成员名称', { exact: true })).toHaveValue('保留的改名')
    expect(await contrast(dialog.getByRole('alert'))).toBeGreaterThanOrEqual(4.5)
    await fits(page, dialog)
    await page.screenshot({ path: info.outputPath(`save-error-${theme}-${scheme}.png`), animations: 'disabled' })
  }
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  expect(audit.writes).toHaveLength(2)
  expect(audit.writes.map(write => write.body)).toEqual(Array(2).fill({ name: '保留的改名', relationship: member.relationship, color: '#00FF00', is_default: true, is_enabled: true }))
  expect(audit.errors).toEqual([])
})

test('取消编辑回到行内触发器且不写入', async ({ page }) => {
  const audit = await setup(page)
  await page.goto('/#/family?month=2026-10')
  const { dialog, trigger } = await openEditor(page)
  await dialog.getByLabel('成员名称', { exact: true }).fill('不应保存')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  await trigger.press('Enter')
  await expect(dialog.getByLabel('成员名称', { exact: true })).toHaveValue(longName)
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  expect(audit.writes).toEqual([])
  expect(audit.errors).toEqual([])
})

test('保存期间防重并锁定关闭和颜色选择', async ({ page }) => {
  const audit = await setup(page), pending = deferred()
  await page.context().route('**/api/v1/family/members/member', async route => {
    if (route.request().method() !== 'PUT') return route.fallback()
    await pending.promise
    await route.fulfill({ json: { code: 0, data: member } })
  })
  await page.goto('/#/family?month=2026-10')
  const { dialog } = await openEditor(page)
  await dialog.getByLabel('成员名称', { exact: true }).press('Enter')
  await expect(dialog.getByRole('button', { name: '保存中…', exact: true })).toBeDisabled()
  await page.locator('#family-member-form').evaluate(form => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
  await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeDisabled()
  await expect(dialog.getByLabel('自定义头像颜色')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  expect(audit.writes).toHaveLength(1)
  pending.release()
  await expect(dialog).toBeHidden()
  expect(audit.errors).toEqual([])
})

test('成员加载与失败不能误报空态，重试恢复焦点', async ({ page }) => {
  const audit = await setup(page), pending = deferred()
  let attempts = 0
  await page.context().route('**/api/v1/family/members', async route => {
    if (route.request().method() !== 'GET') return route.fallback()
    attempts++
    if (attempts === 1) await pending.promise
    await route.fulfill(attempts === 1 ? { status: 503, json: { code: 500, message: '成员读取失败' } } : { json: { code: 0, data: [] } })
  })
  await page.context().route(/\/api\/v1\/family\/(summary|statistics)\?/, route => route.fulfill({ json: { code: 0, data: { ...statistics, total_expense: 0, members: [] } } }))
  await page.goto('/#/family?month=2026-10')
  await expect(page.getByRole('status').filter({ hasText: '正在加载' }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: '管理成员', exact: true })).toBeDisabled()
  await expect(page.getByRole('heading', { name: '暂无家庭成员' })).toBeHidden()
  pending.release()
  const retry = page.getByRole('button', { name: '重新加载', exact: true })
  await expect(retry).toBeEnabled()
  await expect(page.getByRole('heading', { name: '暂无家庭成员' })).toBeHidden()
  await retry.press('Enter')
  await expect(page.getByRole('heading', { name: '暂无家庭成员' })).toBeVisible()
  await expect(page.getByRole('region', { name: '成员支出', exact: true })).toBeFocused()
  expect(audit.writes).toEqual([])
  expect(audit.errors).toEqual([])
})

for (const outcome of ['success', 'failure']) test(`重新加载${outcome}期间移开焦点后不抢回`, async ({ page }) => {
  const audit = await setup(page), pending = deferred()
  let attempts = 0
  await page.context().route('**/api/v1/family/members', async route => {
    if (route.request().method() !== 'GET') return route.fallback()
    attempts++
    if (attempts === 2) await pending.promise
    await route.fulfill(attempts === 1 || outcome === 'failure'
      ? { status: 503, json: { code: 500, message: '成员读取失败' } }
      : { json: { code: 0, data: [member] } })
  })
  await page.goto('/#/family?month=2026-10')
  const retry = page.getByRole('button', { name: '重新加载', exact: true })
  await retry.press('Enter')
  await expect(page.getByRole('button', { name: '重新加载中…', exact: true })).toBeDisabled()
  const month = page.getByLabel('家庭统计月份')
  await month.focus()
  pending.release()
  if (outcome === 'failure') await expect(retry).toBeEnabled()
  else await expect(retry).toBeHidden()
  await expect(month).toBeFocused()
  expect(audit.writes).toEqual([])
  expect(audit.errors).toEqual([])
})

test('停用失败保留确认弹窗、防重与嵌套取消焦点', async ({ page }, info) => {
  const audit = await setup(page), pending = deferred()
  await page.context().route('**/api/v1/family/members/member', async route => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    await pending.promise
    await route.fulfill({ status: 503, json: { code: 500, message: '成员暂时无法停用' } })
  })
  await page.goto('/#/family?month=2026-10')
  const managerTrigger = page.getByRole('button', { name: '管理成员', exact: true })
  await managerTrigger.press('Enter')
  const manager = page.getByRole('dialog', { name: '管理成员', exact: true })
  const disable = manager.getByRole('button', { name: `停用成员 ${longName}`, exact: true })
  await disable.press('Enter')
  const dialog = page.getByRole('dialog', { name: '停用成员', exact: true })
  await dialog.getByRole('button', { name: '确认停用', exact: true }).press('Enter')
  await expect(dialog.getByRole('button', { name: '停用中…', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  pending.release()
  await expect(dialog.getByRole('alert')).toContainText('成员暂时无法停用')
  await expect(dialog.getByRole('alert')).toBeFocused()
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    await fits(page, dialog)
    expect(await contrast(dialog.getByRole('alert'))).toBeGreaterThanOrEqual(4.5)
    expect(await contrast(dialog.getByRole('button', { name: '确认停用', exact: true }))).toBeGreaterThanOrEqual(4.5)
  }
  await page.screenshot({ path: info.outputPath('disable-error.png'), animations: 'disabled' })
  await dialog.getByRole('button', { name: '取消', exact: true }).press('Enter')
  await expect(disable).toBeFocused()
  await expect(manager.locator('.family-management-row')).toContainText('启用')
  await page.keyboard.press('Escape')
  await expect(managerTrigger).toBeFocused()
  expect(audit.writes.map(write => write.method)).toEqual(['DELETE'])
  expect(audit.errors).toEqual([])
})

test('键盘开关、颜色选择、主题切换和管理入口取消均保留状态', async ({ page }, info) => {
  const audit = await setup(page)
  await page.goto('/#/family?month=2026-10')
  const trigger = page.getByRole('button', { name: '管理成员', exact: true })
  await trigger.press('Enter')
  const manager = page.getByRole('dialog', { name: '管理成员', exact: true })
  await manager.getByRole('button', { name: `编辑成员 ${longName}`, exact: true }).press('Enter')
  const dialog = page.getByRole('dialog', { name: '编辑成员', exact: true })
  const enabled = dialog.getByRole('switch', { name: '启用此成员', exact: true })
  const defaultMember = dialog.getByRole('switch', { name: '设为默认成员', exact: true })
  await enabled.press('Space')
  await expect(enabled).not.toBeChecked()
  await expect(defaultMember).not.toBeChecked()
  await expect(defaultMember).toBeDisabled()
  await enabled.press('Space')
  await expect(defaultMember).toBeEnabled()
  await expect(defaultMember).not.toBeChecked()
  await defaultMember.press('Space')
  await dialog.getByRole('button', { name: '选择颜色 #159b67', exact: true }).press('Enter')
  const before = await storage(page)
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    await expect(enabled).toBeChecked()
    await expect(defaultMember).toBeChecked()
    await expect(dialog.getByRole('button', { name: '选择颜色 #159b67', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(dialog.getByLabel('自定义头像颜色')).toHaveValue('#159b67')
    await expect(enabled).toHaveCSS('transition-duration', '0s')
    expect(await contrast(dialog.getByRole('button', { name: '保存', exact: true }))).toBeGreaterThanOrEqual(4.5)
  }
  await page.screenshot({ path: info.outputPath('editor-keyboard.png'), animations: 'disabled' })
  // A real Tab must remain inside the dialog even at its final action.
  await dialog.getByRole('button', { name: '保存', exact: true }).focus()
  await page.keyboard.press('Tab')
  expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  expect(await storage(page)).toEqual(before)
  expect(audit.writes).toEqual([])
  expect(audit.errors).toEqual([])
})

test('新增保存失败保留输入并重试，成功回到管理入口', async ({ page }) => {
  const audit = await setup(page)
  let attempts = 0
  await page.context().route('**/api/v1/family/members', async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    attempts++
    await route.fulfill(attempts === 1 ? { status: 503, json: { code: 500, message: '新增失败，请重试' } }
      : { json: { code: 0, data: { ...member, id: 'new-member', ...route.request().postDataJSON() } } })
  })
  await page.goto('/#/family?month=2026-10')
  const trigger = page.getByRole('button', { name: '管理成员', exact: true })
  await trigger.press('Enter')
  await page.getByRole('button', { name: '新增成员', exact: true }).press('Enter')
  const dialog = page.getByRole('dialog', { name: '新增成员', exact: true })
  await expect(dialog.getByLabel('成员名称', { exact: true })).toBeFocused()
  await dialog.getByLabel('成员名称', { exact: true }).fill(' 新增家人 ')
  await dialog.getByRole('button', { name: '保存', exact: true }).press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('新增失败')
  await expect(dialog.getByLabel('成员名称', { exact: true })).toHaveValue(' 新增家人 ')
  await dialog.getByRole('button', { name: '保存', exact: true }).press('Enter')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
  expect(audit.writes.map(write => write.body)).toEqual(Array(2).fill({ name: '新增家人', relationship: '', color: '#2563EB' }))
  expect(audit.errors).toEqual([])
})

test('classic兼容原色可区分，新主题映射且不写入原色', async ({ page }) => {
  const audit = await setup(page)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.context().route(/\/api\/v1\/family\/(summary|statistics)\?/, route => route.fulfill({ json: { code: 0, data: {
    ...statistics, members: [statistics.members[0], { ...statistics.members[0], member_id: 'other', name: '另一位成员', color: '#FF0000', expense_total: 100 }],
  } } }))
  await page.goto('/#/family?month=2026-10')
  const rows = page.locator('.family-member-row').filter({ has: page.locator('button.family-member-button') })
  await expect(rows).toHaveCount(2)
  const before = await storage(page)
  for (const scheme of ['light', 'dark']) {
    await preview(page, 'classic', scheme)
    await expect(rows.nth(0).locator('.family-member-track i')).toHaveCSS('background-color', 'rgb(0, 255, 0)')
    await expect(rows.nth(1).locator('.family-member-track i')).toHaveCSS('background-color', 'rgb(255, 0, 0)')
    const avatars = await rows.locator('.family-avatar').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).backgroundColor))
    expect(avatars[0]).not.toEqual(avatars[1])
    for (const avatar of await rows.locator('.family-avatar').all()) expect(await contrast(avatar)).toBeGreaterThanOrEqual(4.5)
    for (const theme of THEME_IDS.filter(theme => theme !== 'classic')) {
      await preview(page, theme, scheme)
      await expect(rows.nth(0).locator('.family-member-track i')).not.toHaveCSS('background-color', 'rgb(0, 255, 0)')
      await expect(rows.nth(1).locator('.family-member-track i')).not.toHaveCSS('background-color', 'rgb(255, 0, 0)')
    }
  }
  expect(await storage(page)).toEqual(before)
  expect(audit.writes).toEqual([])
  expect(audit.errors).toEqual([])
})

test('显式更改头像颜色后classic列表和管理器均显示新色', async ({ page }) => {
  const audit = await setup(page)
  let color = member.color
  await page.context().route('**/api/v1/family/**', async route => {
    const request = route.request(), url = new URL(request.url())
    if (request.method() === 'PUT' && url.pathname === '/api/v1/family/members/member') {
      color = request.postDataJSON().color
      return route.fulfill({ json: { code: 0, data: { ...member, color } } })
    }
    if (request.method() !== 'GET') return route.fallback()
    if (url.pathname === '/api/v1/family/members') return route.fulfill({ json: { code: 0, data: [{ ...member, color }] } })
    if (['/api/v1/family/summary', '/api/v1/family/statistics'].includes(url.pathname)) {
      return route.fulfill({ json: { code: 0, data: { ...statistics, members: [{ ...statistics.members[0], color }] } } })
    }
    return route.fallback()
  })
  await page.goto('/#/family?month=2026-10')
  await preview(page, 'classic', 'light')
  const { dialog } = await openEditor(page)
  await dialog.getByRole('button', { name: '选择颜色 #159b67', exact: true }).press('Enter')
  await dialog.getByRole('button', { name: '保存', exact: true }).press('Enter')
  await expect(dialog).toBeHidden()
  const avatar = page.locator('.family-member-button .family-avatar').first()
  await expect(page.locator('.family-member-track i').first()).toHaveCSS('background-color', 'rgb(21, 155, 103)')
  const displayed = await avatar.evaluate(el => getComputedStyle(el).backgroundColor)
  await page.getByRole('button', { name: '管理成员', exact: true }).press('Enter')
  await expect(page.locator('.family-management-row .family-avatar')).toHaveCSS('background-color', displayed)
  expect(audit.writes).toHaveLength(1)
  expect(audit.writes[0]!.body.color).toBe('#159b67')
  expect(audit.errors).toEqual([])
})

for (const width of [320, 390, 768, 1440]) {
  test(`四主题明暗 ${width}px 长名金额、显示色与键盘减少动态`, async ({ page }, info) => {
    test.setTimeout(90_000)
    const audit = await setup(page)
    await page.setViewportSize({ width, height: 1000 })
    await page.goto('/#/family?month=2026-10')
    const row = page.locator('.family-member-button').first()
    await expect(row).toContainText(longName)
    await row.press('Enter')
    const before = await storage(page)
    const ratios: Record<string, number> = {}
    for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
      await preview(page, theme, scheme)
      await fits(page, page.locator('.family-overview'))
      await fits(page, page.locator('.family-member-panel'))
      for (const target of [row.locator('.family-member-name strong'), row.locator('.family-member-amount'), page.locator('.family-total-top strong'), page.locator('.family-category-row strong'), page.locator('.family-category-row > span'), page.locator('.family-budget-monitor .family-wrap').first()]) await fullTextFits(target)
      for (const [label, target] of Object.entries({ avatar: row.locator('.family-avatar'), name: row.locator('.family-member-name strong'), description: row.locator('.family-member-name small'), money: row.locator('.family-member-amount'), budget: page.locator('.family-budget-monitor .tabular-nums'), trial: page.locator('.family-budget-monitor > p') })) {
        const ratio = await contrast(target)
        ratios[`${theme}/${scheme}/${label}`] = ratio
        expect(ratio, `${theme}/${scheme}/${label}`).toBeGreaterThanOrEqual(4.5)
      }
      await expect(page.locator('.family-chevron').first()).toHaveCSS('transition-duration', '0s')
      await expect(row.locator('.family-avatar')).not.toHaveCSS('background-color', 'rgb(0, 255, 0)')
      if (theme === 'classic') {
        await expect(row.locator('.family-member-track i')).toHaveCSS('background-color', 'rgb(0, 255, 0)')
        await expect(page.locator('.family-category-row > i')).toHaveCSS('background-color', 'rgb(255, 255, 0)')
      } else {
        await expect(row.locator('.family-member-track i')).not.toHaveCSS('background-color', 'rgb(0, 255, 0)')
        await expect(page.locator('.family-category-row > i')).not.toHaveCSS('background-color', 'rgb(255, 255, 0)')
      }
      await expect(page.locator('.family-member-panel')).toContainText('¥123,456,789,012.34')
      await page.locator('.finance-page-head').scrollIntoViewIfNeeded()
      await page.screenshot({ path: info.outputPath(`family-${width}-${theme}-${scheme}.png`), fullPage: true, animations: 'disabled' })
      await page.locator('.family-budget-panel').screenshot({ path: info.outputPath(`budget-${width}-${theme}-${scheme}.png`), animations: 'disabled' })
    }
    expect(await storage(page)).toEqual(before)
    expect(audit.writes).toEqual([])
    expect(audit.errors).toEqual([])
    await info.attach('contrast', { contentType: 'application/json', body: JSON.stringify(ratios) })
  })
}
