import { changeWorkspaceScheme } from './fixtures/navigationDisplay'
import { expect, test, type Page } from '@playwright/test'
import { installBuiltAssets } from './builtAssets'
import { guardThemeRequests, probeUnknownThemeRequests, themeRequestAudit } from './fixtures/themeNetwork'

const navKey = 'personal-ledger:workspace:%2Fapi%2Fv1:917:navigation'
const appearanceKey = 'personal-ledger:appearance:v1'
test.use({ serviceWorkers: 'block' })
test.afterEach(async ({ page }, info) => {
  const audit = themeRequestAudit(page)
  if (!audit) return
  await info.attach('network-audit', { contentType: 'application/json', body: JSON.stringify(audit) })
  expect(audit.blocked).toHaveLength(audit.expectedBlocked)
  expect(audit.errors).toEqual([])
})

async function fixture(page: Page, profileReady: Promise<void> = Promise.resolve()) {
  await installBuiltAssets(page.context())
  await page.addInitScript(({ key }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      version: 1, revision: 'theme-fixture',
      value: { mode: 'rail', pinned: ['home', 'transactions', 'statistics', 'budgets', 'inventory', 'more'] },
    }))
  }, { key: navKey })
  await page.context().route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '')
    let data: unknown
    if (path === '/auth/refresh' && route.request().method() === 'POST') data = { access_token: 'theme-fixture-only', expires_in: 3600 }
    else if (route.request().method() !== 'GET') {
      await route.abort()
      throw new Error(`Unexpected mutation: ${path}`)
    } else if (path === '/auth/status') data = { initialized: true }
    else if (path === '/auth/profile') {
      await profileReady
      data = { id: 917, username: 'Theme fixture', created_at: '2026-10-27T00:00:00Z' }
    } else if (path === '/inventory') data = {
      categories: [
        { id: 'food', parent_id: null, name: '食品', kind: 'food', appearance: null, sort_order: 0, archived: false, version: 1 },
        { id: 'vegetable', parent_id: 'food', name: '蔬菜', kind: 'food', appearance: null, sort_order: 0, archived: false, version: 1 },
      ],
      items: [{
        id: 'tomato', name: '番茄', spec: '', category_id: 'vegetable', appearance: null,
        archived: false, version: 1, barcode: '', need_restock: false, created_at: '', updated_at: '',
        batches: [{ id: 'batch', item_id: 'tomato', location: '冰箱冷藏', status: 'have', expires_on: '', quantity: null, unit: '', opened_on: '', confirmed_on: '2026-10-27', version: 1 }],
      }],
    }
    else if (['/accounts', '/categories'].includes(path)) data = { list: [] }
    else { await route.abort('blockedbyclient'); throw new Error(`Missing read fixture: ${path}`) }
    await route.fulfill({ json: { code: 0, data } })
  })
  await guardThemeRequests(page, ['/api/v1/auth/status', '/api/v1/auth/profile', '/api/v1/accounts', '/api/v1/categories', '/api/v1/inventory'])
}

test('首帧 fixture 拒绝未知业务读取', async ({ page }) => {
  await fixture(page)
  await page.goto('/#/inventory')
  await expect(page.getByRole('heading', { name: '物品', exact: true })).toBeVisible()
  themeRequestAudit(page)!.expectedBlocked = 1
  expect(await page.evaluate(async () => {
    try { await fetch('/api/v1/unknown-theme-read'); return 'escaped' }
    catch { return 'blocked' }
  })).toBe('blocked')
})

test('首帧 fixture 拒绝全部未声明业务请求', async ({ page }) => {
  await fixture(page)
  await page.goto('/#/inventory')
  await expect(page.getByRole('heading', { name: '物品', exact: true })).toBeVisible()
  themeRequestAudit(page)!.expectedBlocked = 11
  expect(await probeUnknownThemeRequests(page)).toEqual(Array(11).fill('blocked'))
})

for (const sample of [
  { themeId: 'pearl-lilac', mode: 'light', resolved: 'pearl-lilac', scheme: 'light', background: 'rgb(243, 241, 246)' },
  { themeId: 'pearl-lilac', mode: 'dark', resolved: 'pearl-lilac', scheme: 'dark', background: 'rgb(23, 21, 29)' },
  { themeId: 'mist-blue', mode: 'system', resolved: 'mist-blue', scheme: 'dark', background: 'rgb(20, 25, 34)' },
  { themeId: 'smoky-rose', mode: 'light', resolved: 'smoky-rose', scheme: 'light', background: 'rgb(246, 242, 240)' },
  { themeId: 'future-theme', mode: 'dark', resolved: 'classic', scheme: 'dark', background: 'rgb(16, 24, 23)' },
]) {
  test(`new appearance cold frame ${sample.themeId} ${sample.mode}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await fixture(page)
    await page.addInitScript(({ key, sample }) => {
      localStorage.setItem('theme', 'light')
      localStorage.setItem(key, JSON.stringify({
        version: 1, revision: 'cold-frame', value: { themeId: sample.themeId, mode: sample.mode },
      }))
    }, { key: appearanceKey, sample })
    let release!: () => void
    let entered!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const entryRequested = new Promise<void>(resolve => { entered = resolve })
    await page.route('**/*', async route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/src/main.ts' || /^\/assets\/index-.*\.js$/.test(path)) {
        entered()
        await gate
      }
      return route.fallback()
    })
    try {
      await page.goto('/#/inventory', { waitUntil: 'commit' })
      await entryRequested
      await expect(page.locator('html')).toHaveAttribute('data-ledger-theme', sample.resolved)
      await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', sample.scheme)
      await expect(page.locator('html')).toHaveCSS('background-color', sample.background)
      const canvas = await page.locator('html').evaluate(el => getComputedStyle(el).getPropertyValue('--ledger-canvas').trim())
      await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', canvas)
      expect(await page.locator('html').evaluate(el => getComputedStyle(el).colorScheme)).toBe(sample.scheme)
      expect(await page.evaluate(() => document.querySelector('.ledger-workspace'))).toBeNull()
      await info.attach('new-first-frame', {
        contentType: 'application/json',
        body: JSON.stringify(await page.locator('html').evaluate(el => ({
          theme: el.getAttribute('data-ledger-theme'), scheme: el.getAttribute('data-ledger-scheme'),
          background: getComputedStyle(el).backgroundColor,
        }))),
      })
    } finally { release() }
    await expect(page.getByRole('heading', { name: '物品', exact: true })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-ledger-theme', sample.resolved)
    expect(await page.evaluate(key => ({
      raw: localStorage.getItem(key), legacy: localStorage.getItem('theme'),
    }), appearanceKey)).toEqual({
      raw: JSON.stringify({ version: 1, revision: 'cold-frame', value: { themeId: sample.themeId, mode: sample.mode } }),
      legacy: 'light',
    })
  })
}

for (const preference of ['dark', 'light', 'system', 'invalid', 'blocked']) {
  test(`cold refresh applies ${preference} before application JavaScript loads`, async ({ page }, info) => {
    const dark = preference !== 'light'
    await page.emulateMedia({ colorScheme: preference === 'dark' ? 'light' : 'dark' })
    await fixture(page)
    await page.addInitScript(value => {
      if (value === 'blocked') {
        const original = Storage.prototype.getItem
        Storage.prototype.getItem = function (key) {
          if (key === 'theme') throw new DOMException('Unavailable', 'SecurityError')
          return original.call(this, key)
        }
      } else localStorage.setItem('theme', value)
    }, preference)
    let release!: () => void
    let entered!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const entryRequested = new Promise<void>(resolve => { entered = resolve })
    await page.route('**/*', async route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/src/main.ts' || /^\/assets\/index-.*\.js$/.test(path)) {
        entered()
        await gate
      }
      return route.fallback()
    })
    try {
      await page.goto('/#/inventory?category_id=vegetable', { waitUntil: 'commit' })
      await entryRequested
      await expect(page.locator('#app')).toBeAttached()
      if (dark) await expect(page.locator('html')).toHaveClass(/dark/, { timeout: 1500 })
      else await expect(page.locator('html')).not.toHaveClass(/dark/, { timeout: 1500 })
      expect(await page.locator('html').evaluate(el => getComputedStyle(el).colorScheme)).toBe(dark ? 'dark' : 'light')
      expect(await page.locator('html').evaluate(el => getComputedStyle(el).backgroundColor)).toBe(dark ? 'rgb(16, 24, 23)' : 'rgb(245, 245, 240)')
      // Screenshots wait for fonts/load in Firefox and WebKit; retain pre-script
      // computed styles without waiting for the deliberately blocked module.
      await info.attach('first-frame', { contentType: 'application/json', body: JSON.stringify(await page.locator('html').evaluate(el => ({
        scheme: getComputedStyle(el).colorScheme, background: getComputedStyle(el).backgroundColor,
        appMounted: !!document.querySelector('.ledger-workspace'),
      }))) })
    } finally { release() }
    await expect(page.getByRole('heading', { name: '物品', exact: true })).toBeVisible()
    await expect(page.locator('.inventory-row-button')).toHaveCount(1)
    await page.screenshot({ path: info.outputPath('after-app.png') })
  })
}

test('refresh never paints the default top navigation before loading saved sidebar mode', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  let release!: () => void
  const profileReady = new Promise<void>(resolve => { release = resolve })
  await fixture(page, profileReady)
  try {
    await page.goto('/#/inventory?category_id=vegetable')
    await expect(page.locator('.ledger-workspace')).toBeAttached()
    await expect(page.locator('.ledger-workspace')).toHaveCSS('opacity', '0')
    await expect(page.locator('.ledger-workspace')).toHaveAttribute('inert', '')
    await expect(page.getByRole('status').filter({ hasText: '正在载入界面' })).toBeVisible()
    await page.keyboard.press('Tab')
    expect(await page.locator('.ledger-workspace').evaluate(el => el.contains(document.activeElement))).toBe(false)
  } finally { release() }
  await expect(page.locator('.workspace-rail')).toBeVisible()
  await expect(page.locator('.ledger-workspace')).not.toHaveAttribute('inert', '')
  await expect(page.locator('.ledger-workspace')).toHaveCSS('opacity', '1')
  await expect(page.locator('.inventory-row-button')).toHaveCount(1)
  await expect(page.locator('.ledger-workspace')).toHaveAttribute('data-mode', 'rail')
})

test('native inventory filters become interactive after delayed preference loading and refresh', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  let release!: () => void
  const ready = new Promise<void>(resolve => { release = resolve })
  await fixture(page, ready)
  const location = page.getByLabel('筛选位置', { exact: true })
  const workspace = page.locator('.ledger-workspace')
  async function expectInteractive() {
    await expect(workspace).toHaveAttribute('aria-busy', 'false')
    await expect(workspace).not.toHaveAttribute('inert', '')
    await expect(workspace).toHaveCSS('opacity', '1')
    await location.focus()
    await expect(location).toBeFocused()
  }
  try {
    await page.goto('/#/inventory')
    await expect(page.getByRole('heading', { name: '物品', exact: true })).toBeVisible()
    await expect(workspace).toHaveAttribute('inert', '')
  } finally { release() }
  await expectInteractive()
  await location.selectOption('冰箱冷藏')
  await expect(location).toHaveValue('冰箱冷藏')
  await page.reload()
  await expectInteractive()
  await expect(location).toHaveValue('冰箱冷藏')
  await location.selectOption('')
  await expect(location).toHaveValue('')
  await expect(page.locator('.inventory-row-button')).toHaveCount(1)
})

for (const width of [320, 390, 768, 1440]) {
  test(`theme changes and refresh keep inventory geometry ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' })
    await fixture(page)
    await page.addInitScript(() => {
      if (!localStorage.getItem('theme')) localStorage.setItem('theme', 'light')
    })
    await page.goto('/#/inventory?category_id=vegetable')
    await expect(page.locator('.ledger-workspace')).toHaveAttribute('aria-busy', 'false')
    await expect(page.locator('.inventory-row-button')).toHaveCount(1)
    const frame = page.locator('.finance-frame')
    const initial = await frame.boundingBox()
    expect(initial).not.toBeNull()
    for (const target of ['dark', 'light', 'dark'] as const) {
      await changeWorkspaceScheme(page, target)
      await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', target)
      await page.waitForFunction(() => !document.documentElement.classList.contains('theme-switching'))
      expect(await page.locator('html').evaluate(el => getComputedStyle(el).colorScheme)).toBe(target)
      const box = await frame.boundingBox()
      expect(box).not.toBeNull()
      for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(box![key] - initial![key])).toBeLessThanOrEqual(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath(`inventory-${width}-${target}.png`) })
    }
    await page.reload()
    await expect(page.locator('.ledger-workspace')).toHaveAttribute('aria-busy', 'false')
    await expect(page.locator('.inventory-row-button')).toHaveCount(1)
    await expect(page.locator('html')).toHaveClass(/dark/)
    const reloaded = await frame.boundingBox()
    for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(reloaded![key] - initial![key])).toBeLessThanOrEqual(1)
  })
}

test('system theme changes preserve an open item draft and native date control scheme', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'light' })
  await fixture(page)
  await page.goto('/#/inventory?category_id=vegetable')
  await page.getByRole('button', { name: '添加物品', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '添加物品', exact: true })
  const name = dialog.getByLabel('物品名称', { exact: true })
  await name.fill('新鲜番茄')
  await expect(page.locator('.finance-dialog-enter-active')).toHaveCount(0)
  await dialog.evaluate(async el => { await Promise.all(el.getAnimations({ subtree: true }).map(animation => animation.finished)) })
  const initial = await dialog.boundingBox()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expect.poll(() => page.locator('html').evaluate(el => getComputedStyle(el).colorScheme)).toBe(colorScheme)
    await expect(name).toHaveValue('新鲜番茄')
    await expect(name).toBeFocused()
    expect(await dialog.getByLabel('到期日（选填）').evaluate(el => getComputedStyle(el).colorScheme)).toBe(colorScheme)
    const box = await dialog.boundingBox()
    for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(box![key] - initial![key])).toBeLessThanOrEqual(1)
    await page.screenshot({ path: info.outputPath(`draft-${colorScheme}.png`) })
  }
})

for (const reducedMotion of ['reduce', 'no-preference'] as const) {
  test(`theme fallback commits all control colors immediately with ${reducedMotion}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light', reducedMotion })
    await fixture(page)
    await page.addInitScript(() => Object.defineProperty(document, 'startViewTransition', { value: undefined }))
    await page.goto('/#/inventory')
    await page.locator('.inventory-search').evaluate(el => {
      el.addEventListener('transitionrun', () => el.setAttribute('data-transition-ran', 'true'))
    })
    for (const target of ['dark', 'light'] as const) {
      await changeWorkspaceScheme(page, target)
      await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', target)
      await expect(page.locator('html')).not.toHaveClass(/theme-switching/)
      expect(await page.locator('.inventory-search').evaluate(el => ({
        background: getComputedStyle(el).backgroundColor,
        transitioning: el.getAnimations().length > 0,
      }))).toEqual({ background: target === 'dark' ? 'rgb(37, 51, 48)' : 'rgb(237, 241, 236)', transitioning: false })
    }
    await expect(page.locator('.inventory-search')).not.toHaveAttribute('data-transition-ran', 'true')
  })
}

test('failed preference loading releases the interface and offers retry', async ({ page }) => {
  await fixture(page)
  await page.route('**/auth/profile', route => route.fulfill({ status: 503, json: { message: '暂时不可用' } }))
  await page.goto('/#/inventory')
  await expect(page.locator('.ledger-workspace')).toHaveAttribute('aria-busy', 'false')
  await expect(page.getByRole('heading', { name: '物品', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '重试加载偏好', exact: true })).toBeVisible()
})
