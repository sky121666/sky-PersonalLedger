import { writeFile } from 'node:fs/promises'
import { expect, type Locator, type Page, type Route, type TestInfo } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'
import { THEME_IDS } from '../src/design-system/themes/contract'

test.use({ serviceWorkers: 'block', viewport: { width: 320, height: 850 } })

const origin = new URL(process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550').origin
const longName = '历史家庭采购与交通分类标签名称用于窄屏换行验证LongUnbrokenReference20261106'
const systemName = '系统默认名称用于验证只读操作边界'
const category = { id: 'catalog-history', name: longName, type: 'expense', icon: 'utensils', color: '#34c759', is_system: false, sort_order: 0 }
const tag = { id: 'catalog-history', user_id: 928, name: longName, icon: 'tag', color: '#34c759', is_system: false, used_count: 128, created_at: '', updated_at: '' }
const screens = [
  { path: 'categories', label: '分类', title: '分类管理', editor: '编辑分类', field: '#category-name', empty: '暂无支出分类', data: { list: [category, { ...category, id: 'catalog-system', name: systemName, is_system: true }] }, emptyData: { list: [] } },
  { path: 'tags', label: '标签', title: '标签管理', editor: '编辑标签', field: '#tag-name', empty: '还没有标签', data: [tag, { ...tag, id: 'catalog-system', name: systemName, is_system: true }], emptyData: [] },
] as const

async function saveMatrix(info: TestInfo, name: string, matrix: unknown) {
  const path = info.outputPath(`${name}.json`)
  await writeFile(path, JSON.stringify(matrix, null, 2))
  await info.attach(name, { contentType: 'application/json', path })
}

function nextTabKey(page: Page) {
  // Match core-theme-recovery: macOS WebKit uses Option-Tab to include buttons
  // in native keyboard traversal. Do not focus a target or modify its tabindex.
  return process.platform === 'darwin' && page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab'
}

async function takeKeyboardEntry(page: Page, target: Locator) {
  await page.bringToFront()
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true)
  if (await page.evaluate(() => document.activeElement === document.body)) {
    // Establish a neutral in-page keyboard starting point, as in the core
    // recovery suite. Never click/focus the requested control or edit tabindex.
    const inDialog = await target.evaluate(el => !!el.closest('[role="dialog"]'))
    const heading = inDialog
      ? page.getByRole('dialog').locator('.finance-dialog-head h2')
      : page.locator('main').getByRole('heading', { level: 1 })
    await heading.click()
  }
}

async function keyboardActivate(page: Page, button: Locator) {
  await expect(button).toBeVisible()
  await expect(button).toBeEnabled()
  await takeKeyboardEntry(page, button)
  const forward = nextTabKey(page)
  const backward = forward === 'Alt+Tab' ? 'Alt+Shift+Tab' : 'Shift+Tab'
  // Returning from a dialog/retry may already focus this control. Leave it with
  // the keyboard first, so a tabindex=-1 regression cannot pass as reachable.
  if (await button.evaluate(el => el === document.activeElement)) await page.keyboard.press(backward)
  const backwards = await button.evaluate(el => {
    const active = document.activeElement
    return !!active && active !== document.body && !active.contains(el)
      && !!(el.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING)
  })
  const key = backwards ? backward : forward
  const visited: string[] = []
  let reached = false
  for (let step = 0; step < 40; step++) {
    await page.keyboard.press(key)
    reached = await button.evaluate(el => el === document.activeElement)
    if (reached) break
    visited.push(await page.evaluate(() => {
      const active = document.activeElement
      return `${active?.tagName}: ${active?.getAttribute('aria-label') || active?.id || active?.textContent?.trim().slice(0, 70)}`
    }))
  }
  if (!reached) await saveMatrix(test.info(), 'catalog-keyboard-unreachable', {
    key, visited, target: await button.getAttribute('aria-label') || await button.innerText(),
    documentFocused: await page.evaluate(() => document.hasFocus()),
  })
  expect(reached, `Control unreachable by ${key}: ${JSON.stringify(visited)}`).toBe(true)
  await expect(button).toBeFocused()
  expect(await button.evaluate(el => {
    const style = getComputedStyle(el)
    return el.matches(':focus-visible') &&
      (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 || style.boxShadow !== 'none')
  }), 'keyboard focus must remain visibly indicated').toBe(true)
  await page.keyboard.press('Enter')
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

async function setup(page: Page, path: string, read: (route: Route) => Promise<void>) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const errors = await financeFixture(page, 'top', { contextRoutes: true })
  const writes: string[] = []
  await page.context().route(url => url.origin === origin &&
    (url.pathname === `/api/v1/${path}` || url.pathname.startsWith(`/api/v1/${path}/`)) &&
    !(path === 'categories' && url.pathname === '/api/v1/categories' && !url.searchParams.has('type')), async route => {
    if (route.request().method() !== 'GET') {
      writes.push(`${route.request().method()} ${route.request().url()}`)
      return route.abort('blockedbyclient')
    }
    return read(route)
  })
  return { errors, writes }
}

// Measure composited text against its nearest opaque ancestor. Refuse gradients
// or opacity rather than reporting an inaccurate contrast number for those cases.
async function contrast(locator: Locator) {
  return locator.evaluate(element => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (color: string) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
      return [...ctx.getImageData(0, 0, 1, 1).data]
    }
    const composite = (front: number[], back: number[]) => back.map((c, i) => front[i]! * front[3]! / 255 + c * (1 - front[3]! / 255))
    const luminance = (color: number[]) => color.map(c => c / 255 <= .04045 ? c / 255 / 12.92 : ((c / 255 + .055) / 1.055) ** 2.4)
      .reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i]!, 0)
    const layers: number[][] = []
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.backgroundImage !== 'none' || Number(style.opacity) !== 1) throw Error('Contrast helper requires non-gradient, full-opacity text surfaces')
      const color = rgba(style.backgroundColor)
      layers.unshift(color)
      if (color[3] === 255) break
    }
    if (layers[0]?.[3] !== 255) throw Error('No opaque surface found for contrast measurement')
    const background = layers.reduce((back, front) => composite(front, back), [255, 255, 255])
    const a = luminance(composite(rgba(getComputedStyle(element).color), background))
    const b = luminance(background)
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
  })
}

async function fits(page: Page, scope: Locator) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 'document horizontal overflow').toBeLessThanOrEqual(1)
  expect(await page.locator('main').evaluate(el => el.scrollWidth - el.clientWidth), 'main horizontal overflow').toBeLessThanOrEqual(1)
  for (const element of [scope, ...await scope.locator('article, .finance-dialog-body, .finance-dialog-footer, button').all()]) {
    await expect(element).toBeVisible()
    const geometry = await element.evaluate(el => {
      const box = el.getBoundingClientRect()
      return { left: box.left, right: box.right, overflow: el.scrollWidth - el.clientWidth }
    })
    expect(geometry.left).toBeGreaterThanOrEqual(-1)
    expect(geometry.right).toBeLessThanOrEqual(321)
    expect(geometry.overflow).toBeLessThanOrEqual(1)
  }
}

async function readableName(locator: Locator) {
  const geometry = await locator.evaluate(el => {
    const box = el.getBoundingClientRect()
    const range = document.createRange()
    range.selectNodeContents(el)
    const text = range.getBoundingClientRect()
    return { text: el.textContent, clipped: text.left < box.left - 1 || text.right > box.right + 1 || text.bottom > box.bottom + 1,
      overflow: el.scrollWidth - el.clientWidth }
  })
  expect(geometry.text).toBe(longName)
  expect(geometry.clipped).toBe(false)
  expect(geometry.overflow).toBeLessThanOrEqual(1)
}

async function toneSnapshot(tile: Locator) {
  return tile.evaluate(element => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (color: string) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
      return [...ctx.getImageData(0, 0, 1, 1).data]
    }
    const style = getComputedStyle(element)
    const root = getComputedStyle(document.documentElement)
    const probe = document.createElement('span')
    probe.style.color = 'color-mix(in srgb, #34c759 68%, var(--ledger-text))'
    element.appendChild(probe)
    const classicDisplay = rgba(getComputedStyle(probe).color)
    probe.remove()
    return {
      raw: (element as HTMLElement).style.getPropertyValue('--classification-raw').trim(),
      slot: (element as HTMLElement).style.getPropertyValue('--classification-series').trim(),
      series: rgba(style.getPropertyValue('--classification-series').trim()),
      classicDisplay,
      foreground: rgba(style.color), background: rgba(style.backgroundColor),
      surface: rgba(root.getPropertyValue('--ledger-surface').trim()),
      text: rgba(root.getPropertyValue('--ledger-text').trim()),
    }
  })
}

for (const screen of screens) {
  test(`${screen.label}显示适配：历史原色保全、非绿主题与刷新稳定`, async ({ page }, info) => {
    let reads = 0
    const originalData = JSON.stringify(screen.data)
    const { errors, writes } = await setup(page, screen.path, async route => {
      reads++
      await route.fulfill({ json: { code: 0, data: screen.data } })
    })
    await page.goto(`/#/${screen.path}`)
    const list = page.getByRole('region', { name: `${screen.label}列表`, exact: true })
    const historical = list.locator('article').filter({ has: page.getByRole('heading', { name: longName, exact: true }) })
    const tile = historical.locator('.classification-tone')
    await expect(tile).toBeVisible()
    const preferences = await page.evaluate(() => ({ ...localStorage }))
    const originalIcon = await tile.locator('svg').getAttribute('class')
    const expectedSlot = screen.path === 'categories' ? 'var(--ledger-series-6)' : 'var(--ledger-series-4)'
    const matrix = []
    for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
      await preview(page, theme, scheme)
      const tone = await toneSnapshot(tile)
      expect(tone.raw).toBe('#34c759')
      expect(tone.slot).toBe(expectedSlot)
      const basis = theme === 'classic' ? tone.classicDisplay : tone.series
      for (let channel = 0; channel < 3; channel++) {
        expect(Math.abs(tone.background[channel]! - (basis[channel]! * .09 + tone.surface[channel]! * .91))).toBeLessThanOrEqual(1)
      }
      expect(tone.background[3]).toBe(255)
      expect(tone.foreground).toEqual(theme === 'classic' ? basis : tone.text)
      if (theme !== 'classic') {
        // A green/teal basis cannot pass merely because the tile uses safe text.
        expect(tone.series[1]! > tone.series[0]! && tone.series[1]! >= tone.series[2]!, `${theme}/${scheme} green series`).toBe(false)
        expect(await contrast(tile.locator('svg')), `${theme}/${scheme} icon contrast`).toBeGreaterThanOrEqual(4.5)
      }
      expect(await tile.locator('svg').getAttribute('class')).toBe(originalIcon)
      matrix.push({ theme, scheme, ...tone })
    }
    expect(reads).toBe(1)
    const edit = historical.getByRole('button', { name: `编辑${screen.label} ${longName}`, exact: true })
    await keyboardActivate(page, edit)
    const dialog = page.getByRole('dialog', { name: screen.editor, exact: true })
    const input = dialog.locator(screen.field)
    await expect(input).toHaveValue(longName)
    await input.fill('显示适配不修改原色或草稿')
    for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
      await preview(page, theme, scheme)
      await expect(input).toHaveValue('显示适配不修改原色或草稿')
      await expect(input).toBeFocused()
      await expect(dialog.locator('.shared-icon-trigger-glyph')).toHaveCSS('color', 'rgb(52, 199, 89)')
    }
    await keyboardActivate(page, dialog.getByRole('button', { name: '取消', exact: true }))
    await expect(edit).toBeFocused()
    const beforeReload = await toneSnapshot(tile)
    await page.reload()
    await expect(tile).toBeVisible()
    await preview(page, 'smoky-rose', 'dark')
    expect(await toneSnapshot(tile)).toEqual(beforeReload)
    await expect(historical.locator('h2')).toHaveText(longName)
    expect(reads).toBe(2)
    expect(JSON.stringify(screen.data)).toBe(originalData)
    expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(preferences)
    expect(writes).toEqual([])
    expect(errors).toEqual([])
    await saveMatrix(info, 'classification-presentation-matrix', matrix)
  })

  test(`${screen.label}四主题明暗320px：对比度、长名、系统限制、输入保全与取消焦点`, async ({ page }, info) => {
    test.setTimeout(120_000)
    let reads = 0
    const { errors, writes } = await setup(page, screen.path, async route => {
      reads++
      await route.fulfill({ json: { code: 0, data: screen.data } })
    })
    await page.goto(`/#/${screen.path}`)
    const list = page.getByRole('region', { name: `${screen.label}列表`, exact: true })
    const historical = list.locator('article').filter({ has: page.getByRole('heading', { name: longName, exact: true }) })
    const system = list.locator('article').filter({ has: page.getByRole('heading', { name: systemName, exact: true }) })
    await expect(historical).toBeVisible()
    const preferences = await page.evaluate(() => ({ ...localStorage }))
    const surfaces = new Set<string>()
    const matrix: { theme: string; scheme: string; ratios: Record<string, number> }[] = []
    const edit = historical.getByRole('button', { name: `编辑${screen.label} ${longName}`, exact: true })

    for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
      await preview(page, theme, scheme)
      surfaces.add(await historical.evaluate(el => getComputedStyle(el).backgroundColor))
      const ratios: Record<string, number> = { name: await contrast(historical.locator('h2')) }
      if (screen.path === 'categories') {
        ratios.system = await contrast(system.getByText('系统预设', { exact: true }))
        ratios.selectedType = await contrast(page.getByRole('group', { name: '分类收支类型' }).locator('[aria-pressed="true"]'))
        await expect(system.getByRole('button', { name: /^编辑分类 / })).toHaveCount(0)
        await expect(system.getByRole('button', { name: /^删除分类 / })).toHaveCount(0)
      } else {
        ratios.system = await contrast(system.getByText('默认', { exact: true }))
        ratios.details = await contrast(historical.getByRole('link'))
        await expect(system.getByRole('button', { name: `删除标签 ${systemName}`, exact: true })).toBeDisabled()
        await expect(system.getByRole('button', { name: `编辑标签 ${systemName}`, exact: true })).toBeEnabled()
      }
      await readableName(historical.locator('h2'))
      await fits(page, list)
      await page.screenshot({ path: info.outputPath(`${screen.path}-${theme}-${scheme}-list.png`), fullPage: true, animations: 'disabled' })

      // Start from the opposite scheme; the same input node must survive preview.
      await preview(page, theme, scheme === 'dark' ? 'light' : 'dark')
      await keyboardActivate(page, edit)
      const dialog = page.getByRole('dialog', { name: screen.editor, exact: true })
      const input = dialog.locator(screen.field)
      await expect(input).toBeFocused()
      await expect(input).toHaveValue(longName)
      const node = await input.elementHandle()
      await input.fill(`未保存${screen.label}草稿-${theme}-${scheme}`)
      await preview(page, theme, scheme)
      await expect(input).toHaveValue(`未保存${screen.label}草稿-${theme}-${scheme}`)
      await expect(input).toBeFocused()
      expect(await node!.evaluate((element, selector) => element === document.querySelector(selector), screen.field)).toBe(true)
      await node!.dispose()
      ratios.input = await contrast(input)
      ratios.save = await contrast(dialog.getByRole('button', { name: screen.path === 'categories' ? '保存' : '保存标签', exact: true }))
      ratios.cancel = await contrast(dialog.getByRole('button', { name: '取消', exact: true }))
      for (const [role, ratio] of Object.entries(ratios)) expect(ratio, `${theme}/${scheme}/${role}`).toBeGreaterThanOrEqual(4.5)
      matrix.push({ theme, scheme, ratios })
      await fits(page, dialog)
      await page.screenshot({ path: info.outputPath(`${screen.path}-${theme}-${scheme}-editor.png`), animations: 'disabled' })
      await keyboardActivate(page, dialog.getByRole('button', { name: '取消', exact: true }))
      await expect(dialog).toHaveCount(0)
      await expect(edit).toBeFocused()
      await expect(historical.locator('h2')).toHaveText(longName)
      expect(reads, 'theme/editor changes must not refetch catalog data').toBe(1)
      expect(writes).toEqual([])
    }
    expect(surfaces.size, 'all eight card surfaces consume their appearance tokens').toBe(8)
    expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(preferences)
    expect(errors).toEqual([])
    await saveMatrix(info, 'catalog-contrast-matrix', matrix)
  })

  test(`${screen.label}四主题明暗320px：加载、重复失败、键盘重试与空状态焦点`, async ({ page }, info) => {
    test.setTimeout(120_000)
    let attempts = 0
    let release!: () => void
    let pending: Promise<void>
    const { errors, writes } = await setup(page, screen.path, async route => {
      const attempt = ++attempts
      if (attempt === 1) await pending
      await route.fulfill(attempt <= 2
        ? { status: 503, json: { code: 50300, message: 'catalog fixture read failure' } }
        : { json: { code: 0, data: screen.emptyData } })
    })
    const matrix: { theme: string; scheme: string; error: number; retry: number; empty: number }[] = []
    let firstVisit = true
    for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
      attempts = 0
      pending = new Promise<void>(resolve => { release = resolve })
      try {
        // goto with the same hash is a same-document navigation and keeps the
        // query cache. Each first-load scenario needs a fresh app instance.
        if (firstVisit) {
          await page.goto(`/#/${screen.path}`)
          firstVisit = false
        } else await page.reload()
        await expect(page.getByRole('heading', { name: screen.title, exact: true, level: 1 })).toBeVisible()
        await expect.poll(() => attempts).toBe(1)
        await expect(page.getByRole('status').filter({ hasText: /加载/ })).toBeVisible()
        await expect(page.getByRole('heading', { name: screen.empty, exact: true })).toHaveCount(0)
        await preview(page, theme, scheme)
      } finally {
        release()
      }
      const alert = page.getByRole('alert').filter({ hasText: `${screen.label}加载失败` })
      const retry = page.getByRole('button', { name: `重新加载${screen.label}`, exact: true })
      const list = page.getByRole('region', { name: `${screen.label}列表`, exact: true })
      await expect(alert).toBeVisible()
      const errorRatio = await contrast(alert.locator('p').first())
      const retryRatio = await contrast(retry)
      expect(errorRatio).toBeGreaterThanOrEqual(4.5)
      expect(retryRatio).toBeGreaterThanOrEqual(4.5)
      await fits(page, alert)
      await page.screenshot({ path: info.outputPath(`${screen.path}-${theme}-${scheme}-error.png`), animations: 'disabled' })
      await keyboardActivate(page, retry)
      await expect.poll(() => attempts).toBe(2)
      await expect(retry).toBeEnabled()
      await expect(alert).toBeVisible()
      await expect(page.getByRole('heading', { name: screen.empty, exact: true })).toHaveCount(0)
      await keyboardActivate(page, retry)
      await expect.poll(() => attempts).toBe(3)
      await expect(alert).toHaveCount(0)
      const empty = page.getByRole('heading', { name: screen.empty, exact: true })
      await expect(empty).toBeVisible()
      await expect(list).toBeFocused()
      const emptyRatio = await contrast(empty)
      expect(emptyRatio).toBeGreaterThanOrEqual(4.5)
      await page.keyboard.press(nextTabKey(page))
      await expect(list.getByRole('button', { name: screen.path === 'categories' ? '添加分类' : '创建标签', exact: true })).toBeFocused()
      await fits(page, list)
      await page.screenshot({ path: info.outputPath(`${screen.path}-${theme}-${scheme}-empty.png`), animations: 'disabled' })
      matrix.push({ theme, scheme, error: errorRatio, retry: retryRatio, empty: emptyRatio })
    }
    expect(writes).toEqual([])
    expect(errors).toEqual([])
    await saveMatrix(info, 'catalog-recovery-contrast-matrix', matrix)
  })
}
