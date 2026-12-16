import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
import { guardThemeRequests, probeUnknownThemeRequests, themeRequestAudit } from './fixtures/themeNetwork'

const key = 'personal-ledger:appearance:v1'
test.use({ serviceWorkers: 'block' })
test.afterEach(async ({ page }, info) => {
  const audit = themeRequestAudit(page)
  if (!audit) return
  await info.attach('network-audit', { contentType: 'application/json', body: JSON.stringify(audit) })
  expect(audit.blocked).toHaveLength(audit.expectedBlocked)
  expect(audit.errors).toEqual([])
})

async function fixture(page: Page, raw?: string) {
  const requests: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(`${request.method()} ${request.url()}`)
  })
  const errors = await financeFixture(page, 'rail', { clock: false, contextRoutes: true })
  const audit = await guardThemeRequests(page, ['/api/v1/auth/status', '/api/v1/auth/profile', '/api/v1/accounts', '/api/v1/categories', '/api/v1/inventory'])
  await page.addInitScript(({ key, raw }) => {
    if (!localStorage.getItem('theme')) localStorage.setItem('theme', 'light')
    if (raw !== undefined && localStorage.getItem(key) === null) localStorage.setItem(key, raw)
  }, { key, raw })
  return { requests, blocked: audit.blocked, errors }
}

test('外观 fixture 拒绝全部未声明业务请求', async ({ page }) => {
  await fixture(page)
  await openAppearance(page)
  const audit = themeRequestAudit(page)!
  audit.expectedBlocked = 11
  expect(await probeUnknownThemeRequests(page)).toEqual(Array(11).fill('blocked'))
})

async function openAppearance(page: Page) {
  await page.goto('/#/appearance')
  await expect(page.getByRole('heading', { name: '外观设置', exact: true, level: 1 })).toBeVisible()
  await expect(page.locator('.ledger-workspace')).toHaveAttribute('aria-busy', 'false')
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}

test('预览和取消不改变当前主题、旧键或业务请求', async ({ page }) => {
  const state = await fixture(page)
  await openAppearance(page)
  const requests = state.requests.length
  await page.getByRole('button', { name: '珍珠灰紫', exact: true }).click()
  await page.getByRole('group', { name: '明暗模式', exact: true }).getByRole('button', { name: '深色', exact: true }).click()
  await expect(page.locator('.appearance-preview')).toHaveAttribute('data-ledger-theme', 'pearl-lilac')
  await expect(page.locator('.appearance-preview')).toHaveAttribute('data-ledger-scheme', 'dark')
  await expect(page.locator('html')).toHaveAttribute('data-ledger-theme', 'classic')
  await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', 'light')
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull()
  await page.getByRole('button', { name: '取消预览', exact: true }).click()
  await expect(page.getByRole('button', { name: '经典外观', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('light')
  expect(state.requests.length).toBe(requests)
  expect(state.blocked).toEqual([])
  expect(state.errors).toEqual([])
})

for (const width of [320, 1440]) {
  for (const sample of [
    { id: 'classic', name: '经典外观' },
    { id: 'pearl-lilac', name: '珍珠灰紫' },
    { id: 'mist-blue', name: '雾银蓝' },
    { id: 'smoky-rose', name: '暖银烟玫瑰' },
  ]) for (const scheme of ['light', 'dark'] as const) {
    test(`外观应用与刷新 ${sample.id} ${scheme} ${width}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
      const state = await fixture(page)
      await openAppearance(page)
      await page.getByRole('button', { name: sample.name, exact: true }).click()
      await page.getByRole('group', { name: '明暗模式', exact: true }).getByRole('button', { name: scheme === 'dark' ? '深色' : '浅色', exact: true }).click()
      const apply = page.getByRole('button', { name: '应用外观', exact: true })
      if (sample.id === 'classic' && scheme === 'light') {
        await expect(apply).toBeDisabled()
      } else {
        const beforeRequests = state.requests.length
        await apply.click()
        await expect(page.locator('html')).toHaveAttribute('data-ledger-theme', sample.id)
        await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', scheme)
        expect(state.requests.length).toBe(beforeRequests)
        const saved = await page.evaluate(key => localStorage.getItem(key), key)
        expect(JSON.parse(saved!).value).toEqual({ themeId: sample.id, mode: scheme })
        expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('light')
        await page.reload()
        await expect(page.getByRole('heading', { name: '外观设置', exact: true, level: 1 })).toBeVisible()
        await expect(page.locator('html')).toHaveAttribute('data-ledger-theme', sample.id)
        await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', scheme)
        expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(saved)
      }
      const canvas = await page.locator('html').evaluate(el => getComputedStyle(el).getPropertyValue('--ledger-canvas').trim())
      await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', canvas)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath(`${sample.id}-${scheme}-${width}.png`), fullPage: true })
      expect(state.blocked).toEqual([])
      expect(state.errors).toEqual([])
    })
  }
}

test('保存失败保留预览和原生效外观，重试仅写新键', async ({ page }) => {
  const state = await fixture(page)
  await openAppearance(page)
  await page.getByRole('button', { name: '珍珠灰紫', exact: true }).click()
  await page.evaluate(key => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (name, value) {
      if (name === key) { Storage.prototype.setItem = original; throw new DOMException('Fixture quota', 'QuotaExceededError') }
      return original.call(this, name, value)
    }
  }, key)
  await page.getByRole('button', { name: '应用外观', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('预览已保留')
  await expect(page.getByRole('button', { name: '珍珠灰紫', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('html')).toHaveAttribute('data-ledger-theme', 'classic')
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull()
  await page.getByRole('button', { name: '应用外观', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-ledger-theme', 'pearl-lilac')
  expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('light')
  expect(state.blocked).toEqual([])
  expect(state.errors).toEqual([])
})

test('合作标签页更新保留本页预览，过期草稿不能覆盖新外观', async ({ page, context }) => {
  const state = await fixture(page)
  await openAppearance(page)
  await page.getByRole('button', { name: '珍珠灰紫', exact: true }).click()
  const other = await context.newPage()
  await openAppearance(other)
  await other.getByRole('button', { name: '雾银蓝', exact: true }).click()
  await other.getByRole('button', { name: '应用外观', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-ledger-theme', 'mist-blue')
  await expect(page.getByRole('button', { name: '珍珠灰紫', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('alert')).toContainText('当前预览已保留')
  await expect(page.getByRole('button', { name: '应用外观', exact: true })).toBeDisabled()
  const saved = await page.evaluate(key => localStorage.getItem(key), key)
  await page.getByRole('button', { name: '载入最新外观', exact: true }).click()
  await expect(page.getByRole('button', { name: '雾银蓝', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(saved)
  expect(state.blocked).toEqual([])
  expect(state.errors).toEqual([])
})

test('顶栏快捷切换同样使外观页的旧预览过期，不能直接覆盖', async ({ page }) => {
  const state = await fixture(page)
  await openAppearance(page)
  await page.getByRole('button', { name: '珍珠灰紫', exact: true }).click()
  await page.getByRole('button', { name: '切换到深色模式', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', 'dark')
  await expect(page.getByRole('button', { name: '珍珠灰紫', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: '应用外观', exact: true })).toBeDisabled()
  const saved = await page.evaluate(key => localStorage.getItem(key), key)
  await page.getByRole('button', { name: '载入最新外观', exact: true }).click()
  await expect(page.getByRole('button', { name: '经典外观', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('group', { name: '明暗模式', exact: true }).getByRole('button', { name: '深色', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(saved)
  expect(state.blocked).toEqual([])
  expect(state.errors).toEqual([])
})

for (const raw of ['{broken', JSON.stringify({ version: 9, revision: 'future', value: {} })]) {
  test(`未知或损坏配置阻止静默覆盖 ${raw}`, async ({ page }) => {
    const state = await fixture(page, raw)
    await openAppearance(page)
    await page.getByRole('button', { name: '珍珠灰紫', exact: true }).click()
    await expect(page.getByRole('button', { name: '应用外观', exact: true })).toBeDisabled()
    await expect(page.getByRole('status').filter({ hasText: /原记录已保留/ })).toBeVisible()
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(raw)
    expect(state.blocked).toEqual([])
    expect(state.errors).toEqual([])
  })
}

test('跨标签切换配色不重建打开的编辑器、Query 或未保存输入', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const state = await fixture(page)
  await page.goto('/#/inventory')
  await expect(page.locator('.ledger-workspace')).toHaveAttribute('aria-busy', 'false')
  await page.getByRole('button', { name: '添加物品', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '添加物品', exact: true })
  const name = dialog.getByLabel('物品名称', { exact: true })
  await name.fill('保留中的长中文物品草稿')
  await name.focus()
  await page.evaluate(() => {
    const host = window as unknown as Record<string, unknown>
    const app = (document.querySelector('#app') as unknown as {
      __vue_app__: { _context: { provides: Record<string, unknown> } }
    }).__vue_app__
    const client = Object.values(app._context.provides).find(value =>
      value && typeof (value as { getQueryCache?: unknown }).getQueryCache === 'function',
    ) as { getQueryCache(): { getAll(): unknown[] } }
    host.__appearanceEditorBefore = {
      dialog: document.querySelector('[role="dialog"]'), input: document.activeElement,
      client, queries: client.getQueryCache().getAll(),
    }
  })
  const other = await context.newPage()
  await openAppearance(other)
  await other.getByRole('button', { name: '珍珠灰紫', exact: true }).click()
  await other.getByRole('group', { name: '明暗模式', exact: true }).getByRole('button', { name: '深色', exact: true }).click()
  const before = state.requests.length
  await other.getByRole('button', { name: '应用外观', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-ledger-theme', 'pearl-lilac')
  await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', 'dark')
  await expect(name).toHaveValue('保留中的长中文物品草稿')
  await expect(name).toBeFocused()
  expect(await page.evaluate(() => {
    const before = (window as unknown as Record<string, unknown>).__appearanceEditorBefore as {
      dialog: Element; input: Element; client: { getQueryCache(): { getAll(): unknown[] } }; queries: unknown[]
    }
    const queries = before.client.getQueryCache().getAll()
    return {
      dialog: before.dialog === document.querySelector('[role="dialog"]'),
      input: before.input === document.activeElement,
      queries: before.queries.length === queries.length && before.queries.every(query => queries.includes(query)),
    }
  })).toEqual({ dialog: true, input: true, queries: true })
  expect(state.requests.length).toBe(before)
  expect(await dialog.getByLabel('到期日（选填）').evaluate(el => getComputedStyle(el).colorScheme)).toBe('dark')
  await page.keyboard.press('Escape')
  const discard = page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true })
  await expect(discard).toBeVisible()
  await discard.getByRole('button', { name: '放弃修改', exact: true }).click()
  await expect(page.getByRole('button', { name: '添加物品', exact: true })).toBeFocused()
  expect(state.blocked).toEqual([])
  expect(state.errors).toEqual([])
})

test('未知主题保留原 ID，用户明确选择并应用后才替换', async ({ page }) => {
  const raw = JSON.stringify({ version: 1, revision: 'unknown-id', value: { themeId: 'future-theme', mode: 'dark' } })
  const state = await fixture(page, raw)
  await openAppearance(page)
  await expect(page.locator('html')).toHaveAttribute('data-ledger-theme', 'classic')
  await page.getByRole('button', { name: '切换到浅色模式', exact: true }).click()
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(raw)
  await page.getByRole('button', { name: '暖银烟玫瑰', exact: true }).click()
  await page.getByRole('button', { name: '应用外观', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-ledger-theme', 'smoky-rose')
  expect(JSON.parse((await page.evaluate(key => localStorage.getItem(key), key))!).value).toEqual({
    themeId: 'smoky-rose', mode: 'dark',
  })
  expect(state.blocked).toEqual([])
  expect(state.errors).toEqual([])
})

test('无 Web Locks 时，真实 IndexedDB 互斥仍拒绝合作标签页过期覆盖', async ({ page, context }) => {
  test.skip(process.env.LEDGER_WEB_E2E_ISOLATED === '1' || Boolean(process.env.LEDGER_WEB_E2E_DIST_DIR),
    '该用例需要 Vite 源码模块，不在隔离后端或生产产物套件中运行')
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined })
    const host = window as unknown as Record<string, unknown>
    host.__appearanceWrites = 0
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (name, value) {
      original.call(this, name, value)
      if (name === 'personal-ledger:appearance:v1') host.__appearanceWrites = Number(host.__appearanceWrites) + 1
    }
  })
  const state = await fixture(page)
  await openAppearance(page)
  const other = await context.newPage()
  await openAppearance(other)
  for (const target of [page, other]) {
    expect(await target.evaluate(() => navigator.locks === undefined && typeof indexedDB !== 'undefined')).toBe(true)
    await target.evaluate(async () => {
      const modulePath = '/src/platform/storage/appearancePreferences.ts'
      const { commitAppearancePreferences } = await import(modulePath)
      ;(window as unknown as Record<string, unknown>).__commitAppearance = commitAppearancePreferences
    })
  }
  const results = await Promise.all([page, other].map((target, index) =>
    target.evaluate(async index => {
      const commit = (window as unknown as Record<string, unknown>).__commitAppearance as (
        storage: Storage, value: { themeId: string; mode: 'dark' }, revision: null,
      ) => Promise<{ status: string }>
      return commit(localStorage, { themeId: index === 0 ? 'pearl-lilac' : 'mist-blue', mode: 'dark' }, null)
    }, index),
  ))
  expect(results.map(result => result.status).sort()).toEqual(['conflict', 'saved'])
  const writes = await Promise.all([page, other].map(target => target.evaluate(() =>
    Number((window as unknown as Record<string, unknown>).__appearanceWrites),
  )))
  expect(writes[0]! + writes[1]!).toBe(1)
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), key)
  expect(saved.value).toEqual({ themeId: results[0]!.status === 'saved' ? 'pearl-lilac' : 'mist-blue', mode: 'dark' })
  expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('light')
  expect(state.blocked).toEqual([])
  expect(state.errors).toEqual([])
})

test('自定义配色仅应用后生效，手机上可预览、取消、重载、重置及保留原色', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 660 })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
  const state = await fixture(page)
  await openAppearance(page)
  const toggle = page.getByRole('switch', { name: '自定义配色' })
  const apply = page.getByRole('button', { name: '应用外观', exact: true })
  const cancel = page.getByRole('button', { name: '取消预览' })
  const color = (name: string) => page.getByRole('textbox', { name: name + ' HEX' })
  const css = (role: string, selector = 'html') => page.locator(selector).evaluate(
    (e, role) => getComputedStyle(e).getPropertyValue('--ledger-' + role).trim(), role)
  const original = await css('action')
  await toggle.click()
  await color('主色').fill('#A')
  await expect(apply).toBeDisabled()
  await expect(color('主色')).toHaveAttribute('aria-invalid', 'true')
  await color('主色').fill('822034')
  await color('收支卡').fill('#343267')
  await color('收入').fill('#183c77')
  await color('支出').fill('#812109')
  await expect.poll(() => css('action', '.appearance-preview')).toBe('#822034')
  expect(await css('action')).toBe(original)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await cancel.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull()
  await toggle.click()
  await color('主色').fill('#822034')
  await color('收支卡').fill('#343267')
  await color('收入').fill('#183c77')
  await color('支出').fill('#812109')
  const card = await css('flow-start', '.appearance-preview')
  await page.locator('.palette-editor').evaluate(el => el.scrollIntoView({ block: 'start' }))
  await page.screenshot({ path: info.outputPath('custom-mobile-editor.png'), animations: 'disabled' })
  expect(await page.locator('.palette-field input').evaluateAll(nodes => nodes.every(input => input.scrollWidth <= input.clientWidth + 1))).toBe(true)
  await apply.click()
  await expect.poll(() => css('action')).toBe('#822034')
  await page.reload()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  expect(await css('flow-start')).toBe(card)
  expect(await css('income')).toBe('#183c77')
  expect(await css('series-expense')).toBe('#812109')
  await page.getByRole('button', { name: '恢复默认配色' }).click()
  await expect(color('主色')).toHaveValue('#395b93')
  await cancel.click()
  await expect(color('主色')).toHaveValue('#822034')
  await toggle.click()
  await apply.click()
  await expect.poll(() => css('action')).toBe(original)
  await page.reload()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await toggle.click()
  await expect(color('支出')).toHaveValue('#812109')
  expect(state.errors).toEqual([])
})


test('只修改颜色时其他窗口跟随，切换明暗保留自选值，编辑中避免覆盖', async ({ page, context }) => {
  const state = await fixture(page)
  await openAppearance(page)
  const other = await context.newPage()
  await openAppearance(other)
  const field = (p: Page) => p.getByRole('textbox', { name: '主色 HEX' })
  const save = (p: Page) => p.getByRole('button', { name: '应用外观', exact: true })
  await other.getByRole('switch', { name: '自定义配色' }).click()
  await field(other).fill('#584796')
  await save(other).click()
  await expect(field(page)).toHaveValue('#584796')
  await page.getByRole('button', { name: '切换到深色模式', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', 'dark')
  await expect(other.locator('html')).toHaveAttribute('data-ledger-scheme', 'dark')
  await expect(field(other)).toHaveValue('#584796')
  await field(page).fill('#432132')
  await field(other).fill('#035a59')
  await save(other).click()
  await expect(page.getByRole('alert')).toContainText('当前预览已保留')
  await expect(field(page)).toHaveValue('#432132')
  await expect(save(page)).toBeDisabled()
  await page.getByRole('button', { name: '载入最新外观', exact: true }).click()
  await expect(field(page)).toHaveValue('#035a59')
  expect(state.errors).toEqual([])
})
