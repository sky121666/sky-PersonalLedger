import { expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'

// Representative T6 recovery coverage. The full successful-theme matrix lives
// elsewhere; these tests use real Vue routes, browser-only data and no services.
test.use({ serviceWorkers: 'block', viewport: { width: 320, height: 850 } })

type Scheme = 'light' | 'dark'

async function preview(page: Page, scheme: Scheme) {
  const preferences = await page.evaluate(() => ({ ...localStorage }))
  await page.evaluate(scheme => {
    const root = document.documentElement
    root.dataset.ledgerTheme = 'pearl-lilac'
    root.dataset.ledgerScheme = scheme
    root.classList.toggle('dark', scheme === 'dark')
    root.style.colorScheme = scheme
  }, scheme)
  await expect(page.locator('html')).toHaveAttribute('data-ledger-theme', 'pearl-lilac')
  await expect(page.locator('html')).toHaveAttribute('data-ledger-scheme', scheme)
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(preferences)
}

async function setup(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  return financeFixture(page, 'top', { contextRoutes: true })
}

async function fitsViewport(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  expect(await page.locator('main').evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
  for (const dialog of await page.getByRole('dialog').all()) {
    await horizontallyUnclipped(dialog)
    const body = dialog.locator('.finance-dialog-body')
    await expect(body).toHaveCount(1)
    await horizontallyUnclipped(body)
    const fileActions = dialog.getByRole('button', { name: /^(上传凭证附件|重试上传 |移除待上传附件 |下载附件 |移除附件 |预览附件 )/ })
    const saveActions = dialog.locator('button[type="submit"][form="transaction-form"]')
    for (const control of [...await fileActions.all(), ...await saveActions.all()]) {
      await horizontallyUnclipped(control)
    }
  }
}

async function horizontallyUnclipped(locator: Locator) {
  await expect(locator).toBeVisible()
  const geometry = await locator.evaluate(element => {
    const box = element.getBoundingClientRect()
    let left = 0, right = innerWidth
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (!['hidden', 'clip', 'auto', 'scroll'].includes(getComputedStyle(parent).overflowX)) continue
      const bounds = parent.getBoundingClientRect()
      left = Math.max(left, bounds.left + parent.clientLeft)
      right = Math.min(right, bounds.left + parent.clientLeft + parent.clientWidth)
    }
    return {
      name: element.getAttribute('aria-label') || element.className,
      overflow: element.scrollWidth - element.clientWidth,
      clippedLeft: left - box.left, clippedRight: box.right - right,
    }
  })
  expect(geometry.overflow, `${geometry.name}: horizontal scroll/crop`).toBeLessThanOrEqual(1)
  expect(geometry.clippedLeft, `${geometry.name}: left edge clipped`).toBeLessThanOrEqual(1)
  expect(geometry.clippedRight, `${geometry.name}: right edge clipped`).toBeLessThanOrEqual(1)
}

async function readableText(locator: Locator) {
  await expect(locator).toBeVisible()
  const geometry = await locator.evaluate(element => {
    const box = element.getBoundingClientRect()
    const range = document.createRange()
    range.selectNodeContents(element)
    const text = range.getBoundingClientRect()
    return {
      left: box.left, right: box.right, viewport: innerWidth,
      overflow: element.clientWidth ? element.scrollWidth - element.clientWidth : 0,
      clipped: text.left < box.left - 1 || text.right > box.right + 1,
    }
  })
  expect(geometry.left).toBeGreaterThanOrEqual(-1)
  expect(geometry.right).toBeLessThanOrEqual(geometry.viewport + 1)
  expect(geometry.overflow).toBeLessThanOrEqual(1)
  expect(geometry.clipped).toBe(false)
}

// Only used for solid notice/button surfaces, not gradient account cards.
async function contrast(locator: Locator) {
  return locator.evaluate(element => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (color: string) => {
      canvas.clearRect(0, 0, 1, 1)
      canvas.fillStyle = color
      canvas.fillRect(0, 0, 1, 1)
      return [...canvas.getImageData(0, 0, 1, 1).data]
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

function nextTabKey(page: Page) {
  // macOS WebKit's native Option-Tab includes clickable controls; ordinary Tab
  // follows the OS text-fields-only setting. Both use the real tab order and
  // skip tabindex=-1; never emulate this by focusing or changing the DOM.
  // https://support.apple.com/guide/safari/cpsh003/mac
  return process.platform === 'darwin' && page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab'
}

async function keyboardActivate(page: Page, button: Locator) {
  await expect(button).toBeVisible()
  await expect(button).toBeEnabled()
  // Activate only the test window (native file choosers may blur it), never a
  // DOM target. Reachability below still depends entirely on real key presses.
  await page.bringToFront()
  await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true)
  if (await page.evaluate(() => document.activeElement === document.body)) {
    // Native chooser dismissal can leave a browser-chrome tab starting point.
    // A real click on the task heading establishes a neutral in-page entry;
    // never click/focus the requested control or alter its tabindex.
    const entry = await button.evaluate(element => element.closest('[role="dialog"]') ? 'dialog' : 'main')
    const heading = entry === 'dialog'
      ? page.getByRole('dialog').locator('.finance-dialog-head h2')
      : page.locator('main').getByRole('heading', { level: 1 })
    await heading.click()
    await test.info().attach('keyboard-neutral-entry', {
      contentType: 'application/json', body: JSON.stringify({ entry, target: await button.getAttribute('aria-label') || await button.innerText() }),
    })
  }
  const visited: string[] = []
  let reached = false
  // A retry may correctly retain focus. Move to its predecessor with the real
  // keyboard before checking forward reachability, instead of forcing a full
  // document/browser-toolbar cycle. tabindex=-1 still cannot be reached by Tab.
  if (await button.evaluate(element => element === document.activeElement)) {
    await page.keyboard.press(nextTabKey(page) === 'Alt+Tab' ? 'Alt+Shift+Tab' : 'Shift+Tab')
  }
  // A failed request may restore a content region after the retry button.
  // Traverse backwards in that case rather than leaving the document to wrap
  // through browser chrome. Negative tabindex is skipped in either direction.
  const backwards = await button.evaluate(element => {
    const active = document.activeElement
    return !!active && active !== document.body && !active.contains(element)
      && !!(element.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING)
  })
  const tabKey = backwards ? nextTabKey(page).replace('Tab', 'Shift+Tab') : nextTabKey(page)
  for (let step = 0; step < 40; step++) {
    await page.keyboard.press(tabKey)
    reached = await button.evaluate(element => element === document.activeElement)
    if (reached) break
    visited.push(await page.evaluate(() => {
      const active = document.activeElement
      return `${active?.tagName}: ${active?.getAttribute('aria-label') || active?.getAttribute('id') || active?.textContent?.trim().slice(0, 70)}`
    }))
  }
  if (!reached) {
    const diagnostics = await button.evaluate(element => ({
      documentFocused: document.hasFocus(), activeTag: document.activeElement?.tagName,
      activeHTML: document.activeElement?.tagName === 'BODY' ? 'BODY' : document.activeElement?.outerHTML,
      targetHTML: element.outerHTML, tabIndex: (element as HTMLElement).tabIndex,
      inertAncestor: !!element.closest('[inert]'), hiddenAncestor: !!element.closest('[aria-hidden="true"]'),
      dialogs: document.querySelectorAll('[role="dialog"]').length,
    }))
    await test.info().attach('keyboard-unreachable', {
      contentType: 'application/json', body: JSON.stringify({ key: tabKey, visited, ...diagnostics }),
    })
  }
  expect(reached, `Button unreachable after 40 Tabs. Visited: ${JSON.stringify(visited)}`).toBe(true)
  await expect(button).toBeFocused()
  expect(await button.evaluate(element => {
    const style = getComputedStyle(element)
    return element.matches(':focus-visible') && (
      (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== 'none'
    )
  })).toBe(true)
  await page.keyboard.press('Enter')
}

async function expectRecoveryFocus(page: Page, info: TestInfo, name: string, scope: 'main' | 'dialog') {
  const snapshot = () => page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null
    return {
      tag: active?.tagName, label: active?.getAttribute('aria-label'),
      id: active?.id, text: active?.textContent?.trim().slice(0, 90),
      inMain: !!active?.closest('main'), inDialog: !!active?.closest('[role="dialog"]'),
      visible: !!active?.getClientRects().length,
      disabled: !!active?.matches(':disabled, [aria-disabled="true"]'),
    }
  })
  const immediate = await snapshot()
  await page.keyboard.press(nextTabKey(page))
  const nextTab = await snapshot()
  await info.attach(`${name}-focus`, { contentType: 'application/json', body: JSON.stringify({ immediate, nextTab }) })
  // Do not prescribe a particular button. A heading, content region or action
  // within the recovered task is valid; dropping focus to body is not.
  // Soft assertions keep the independent geometry/byte checks running while
  // still failing the test for a production focus regression.
  expect.soft(immediate, `${name}: recovery must retain focus in the ${scope}, not body`).toMatchObject({
    [scope === 'main' ? 'inMain' : 'inDialog']: true, visible: true, disabled: false,
  })
  expect.soft(nextTab, `${name}: the next Tab must reach a usable control`).toMatchObject({ visible: true, disabled: false })
  expect.soft(nextTab.tag).not.toBe('BODY')
  if (scope === 'dialog') expect.soft(nextTab.inDialog, 'Recovery must preserve the modal focus boundary').toBe(true)
}

const metadata = {
  contract_version: 1, month: '2026-10', current_month: '2026-10', next_month: '2026-11',
  month_timezone: 'Asia/Shanghai', month_utc_offset_seconds: 28800,
  month_timezone_basis: 'server_local', unknown_scope_count: 0,
}
const screens = [
  {
    path: 'accounts', title: '账户', loading: '账户加载中…', failure: '账户加载失败',
    empty: '开始管理您的资产', retry: '重新加载账户',
    emptyData: { list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 },
  },
  {
    path: 'transactions', title: '账单明细', loading: '交易加载中…', failure: '交易加载失败',
    empty: '暂无交易记录', retry: '重新加载交易',
    emptyData: { list: [], total: 0, page: 1, page_size: 20 },
  },
  {
    path: 'budgets', title: '预算管理', loading: '正在加载预算…', failure: '预算加载失败',
    empty: '暂未设置月度总预算', retry: '重新加载预算',
    emptyData: { total_budget: null, category_budgets: [], member_budgets: [], metadata },
  },
] as const

for (const scheme of ['light', 'dark'] as const) {
  for (const screen of screens) {
    test(`${screen.path} loading → repeated error → keyboard retry → empty at 320 ${scheme}`, async ({ page }, info) => {
      const errors = await setup(page)
      let release!: () => void
      const pending = new Promise<void>(resolve => { release = resolve })
      let requests = 0
      await page.route(url => url.pathname === `/api/v1/${screen.path}` && (screen.path !== 'accounts' || url.searchParams.get('include_archived') === 'true'), async route => {
        expect(route.request().method()).toBe('GET')
        const attempt = ++requests
        if (attempt === 1) await pending
        await route.fulfill(attempt <= 2
          ? { status: 503, json: { code: 50300, message: 'T6 模拟读取失败' } }
          : { json: { code: 0, data: screen.emptyData } })
      })
      try {
        await page.goto(`/#/${screen.path}`)
        await expect(page.getByRole('heading', { name: screen.title, exact: true, level: 1 })).toBeVisible()
        await expect.poll(() => requests).toBe(1)
        const loading = page.getByRole('status').filter({ hasText: screen.loading })
        await expect(loading).toBeVisible()
        await preview(page, scheme)
        await readableText(loading)
        await expect(page.getByText(screen.empty, { exact: true })).toHaveCount(0)
        if (screen.path === 'accounts') await expect(page.locator('.asset-overview')).toHaveCount(0)
        if (screen.path === 'budgets') await expect(page.getByRole('button', { name: '添加分类预算', exact: true })).toBeDisabled()
        await fitsViewport(page)
      } finally {
        release()
      }

      const alert = page.getByRole('alert').filter({ hasText: screen.failure })
      const retry = page.getByRole('button', { name: screen.retry, exact: true })
      await expect(alert).toBeVisible()
      await expect(page.getByText(screen.empty, { exact: true })).toHaveCount(0)
      if (screen.path === 'accounts') await expect(page.locator('.asset-overview')).toHaveCount(0)
      if (screen.path === 'budgets') await expect(page.getByText('暂无分类预算', { exact: true })).toHaveCount(0)
      await readableText(alert.locator('p').first())
      expect(await contrast(alert.locator('p').first()), `${screen.path}/${scheme} error text`).toBeGreaterThanOrEqual(4.5)
      expect(await contrast(retry), `${screen.path}/${scheme} retry text`).toBeGreaterThanOrEqual(4.5)
      await page.screenshot({ path: info.outputPath('read-error.png'), fullPage: true, animations: 'disabled' })

      await keyboardActivate(page, retry)
      await expect.poll(() => requests).toBe(2)
      await expect(alert).toBeVisible()
      await expect(retry).toBeEnabled()
      await expect(page.getByText(screen.empty, { exact: true })).toHaveCount(0)
      await keyboardActivate(page, retry)
      await expect.poll(() => requests).toBe(3)
      await expect(page.getByText(screen.empty, { exact: true })).toBeVisible()
      await expect(alert).toHaveCount(0)
      await expect(page.getByRole('status').filter({ hasText: screen.loading })).toHaveCount(0)
      await expectRecoveryFocus(page, info, `${screen.path}-recovered`, 'main')
      if (screen.path === 'accounts') await expect(page.getByRole('button', { name: '添加第一张卡', exact: true })).toBeEnabled()
      if (screen.path === 'transactions') await expect(page.getByRole('button', { name: '点击加载更多', exact: true })).toHaveCount(0)
      if (screen.path === 'budgets') {
        await expect(page.getByText('暂无分类预算', { exact: true })).toBeVisible()
        await expect(page.getByRole('button', { name: '立即设置', exact: true })).toBeEnabled()
      }
      await fitsViewport(page)
      await page.screenshot({ path: info.outputPath('recovered-empty.png'), fullPage: true, animations: 'disabled' })
      expect(errors).toEqual([])
    })
  }

  test(`long balances, transaction remarks and over-budget amounts stay readable at 320 ${scheme}`, async ({ page }, info) => {
    const errors = await setup(page)
    const name = '家庭长期储蓄与日常支出专用账户名称用于窄屏回归'
    const categoryName = '家庭日常采购及耐用品维护分类名称用于窄屏回归'
    const remark = '跨月家庭采购凭证核对备注：Invoice20261028FamilyPurchaseReference000128'
    const amount = 12345678901.23
    const account = { id: 'bank', name, type: 'bank_card', icon: 'landmark', color: '#007aff', current_balance: amount, initial_balance: amount, total_paid: 0, sort_order: 0, is_archived: false, debt_tracking_mode: 'legacy' }
    const category = { id: 'food', name: categoryName, type: 'expense', icon: 'utensils', color: '#007aff', sort_order: 0 }
    const transaction = { id: 'transaction', type: 'expense', amount, account_id: account.id, account, category_id: category.id, category, transaction_date: '2026-10-28T12:00:00+08:00', remark, source: 'manual', tags: '[]', images: '', member_id: 'member', edit_version: 'long-transaction-v1' }
    const budget = { id: 'total', category_id: null, amount, period: 'monthly', alert_threshold: 80, is_active: true, spent: 13580246791.35, remaining: -1234567890.12, percentage: 110, scope_basis: 'recorded', effective_month: '2026-10', latest_revision: 1 }
    const data: Record<string, unknown> = {
      '/accounts': { list: [account], total_assets: amount, total_liabilities: 0, net_assets: amount },
      '/categories': { list: [category] },
      '/transactions': { list: [transaction], total: 1, page: 1, page_size: 20 },
      '/transactions/transaction': transaction,
      '/budgets': { total_budget: budget, category_budgets: [{ ...budget, id: 'food-budget', category_id: 'food', category_name: categoryName }], member_budgets: [], metadata },
    }
    await page.route(url => Object.prototype.hasOwnProperty.call(data, url.pathname.replace('/api/v1', '')), route => {
      expect(route.request().method()).toBe('GET')
      return route.fulfill({ json: { code: 0, data: data[new URL(route.request().url()).pathname.replace('/api/v1', '')] } })
    })

    await page.goto('/#/accounts')
    const cardAmount = page.locator('.wallet-side .account-card-amount')
    await expect(cardAmount).toContainText('12,345,678,901.23')
    await preview(page, scheme)
    await readableText(cardAmount)
    await readableText(page.locator('.asset-overview-value'))
    await expect(page.getByRole('button', { name: `切换账户，当前${name}`, exact: true })).toBeVisible()
    await fitsViewport(page)
    await page.screenshot({ path: info.outputPath('long-account.png'), fullPage: true, animations: 'disabled' })

    await page.goto('/#/transactions')
    const transactionAmount = page.locator('.transaction-amount')
    await expect(transactionAmount).toHaveText('−12,345,678,901.23')
    await preview(page, scheme)
    await readableText(transactionAmount)
    await expect(page.locator('.transaction-remark')).toHaveAttribute('title', remark)
    await fitsViewport(page)
    const open = page.getByRole('button', { name: `查看交易 ${remark}`, exact: true })
    await keyboardActivate(page, open)
    const editor = page.getByRole('dialog', { name: '编辑交易', exact: true })
    await expect(editor.locator('#transaction-remark')).toHaveValue(remark)
    expect(Number(await editor.locator('#transaction-amount').inputValue())).toBe(amount)
    await fitsViewport(page)
    await page.keyboard.press('Escape')
    await expect(editor).toHaveCount(0)
    await expect(open).toBeFocused()
    await page.screenshot({ path: info.outputPath('long-transaction.png'), fullPage: true, animations: 'disabled' })

    await page.goto('/#/budgets')
    const total = page.locator('.budget-total-amount')
    await expect(total).toContainText('12,345,678,901.23')
    await preview(page, scheme)
    await readableText(total)
    await readableText(page.getByRole('link', { name: '查看总预算已用明细', exact: true }))
    const exceeded = page.locator('.budget-total-usage')
    await expect(exceeded).toHaveText('超支 ¥1,234,567,890.12')
    await readableText(exceeded)
    expect(await contrast(exceeded)).toBeGreaterThanOrEqual(4.5)
    await readableText(page.locator('.budget-row-title'))
    const progress = page.getByRole('progressbar', { name: '月度总预算使用率', exact: true })
    await expect(progress).toHaveAttribute('aria-valuenow', '100')
    await expect(progress).toHaveAttribute('aria-valuetext', '已使用 110%')
    await fitsViewport(page)
    await page.screenshot({ path: info.outputPath('long-budget.png'), fullPage: true, animations: 'disabled' })
    expect(errors).toEqual([])
  })

  test(`attachment failure keeps its name, bytes and keyboard retry at 320 ${scheme}`, async ({ page, browserName }, info) => {
    const errors = await setup(page)
    // WebKit's intercepted multipart body omits file bytes. Observe the real
    // XHR FormData in every engine; do not change its payload or delay send().
    await page.addInitScript(() => {
      const observed: Promise<{ bytes: number[]; name: string; type: string; category: FormDataEntryValue | null; refId: FormDataEntryValue | null }>[] = []
      Object.assign(window, { t6UploadObservations: observed })
      const send = XMLHttpRequest.prototype.send
      XMLHttpRequest.prototype.send = function(body) {
        if (body instanceof FormData) {
          const file = body.get('file')
          if (file instanceof File) {
            const category = body.get('category'), refId = body.get('ref_id')
            observed.push(file.arrayBuffer().then(buffer => ({
              bytes: [...new Uint8Array(buffer)], name: file.name, type: file.type, category, refId,
            })))
          }
        }
        return send.call(this, body)
      }
    })
    const filename = '家庭采购凭证-2026年十月家电维修与日常补货明细.pdf'
    const bytes = '%PDF-T6-recoverable-attachment-bytes'
    const uploads: Buffer[] = []
    await page.route(url => url.pathname === '/api/v1/upload', route => {
      expect(route.request().method()).toBe('POST')
      uploads.push(route.request().postDataBuffer()!)
      return route.fulfill(uploads.length < 3
        ? { status: 503, json: { code: 50300, message: 'T6 模拟附件服务暂不可用' } }
        : { json: { code: 0, data: { path: `928/transactions/transaction/${filename}`, filename, size: Buffer.byteLength(bytes) } } })
    })
    await page.goto('/#/transactions')
    await page.getByRole('button', { name: '查看交易 家庭采购', exact: true }).click()
    const editor = page.getByRole('dialog', { name: '编辑交易', exact: true })
    await expect(editor.locator('#transaction-amount')).toBeEnabled()
    await preview(page, scheme)
    const uploader = editor.getByRole('button', { name: '上传凭证附件', exact: true })
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), keyboardActivate(page, uploader)])
    await chooser.setFiles({ name: filename, mimeType: 'application/pdf', buffer: Buffer.from(bytes) })
    const failed = editor.getByRole('status').filter({ hasText: `${filename} · 待重试，文件已保留` })
    const retry = editor.getByRole('button', { name: `重试上传 ${filename}`, exact: true })
    await expect(failed).toBeVisible()
    await readableText(failed.locator('span'))
    expect(await contrast(failed.locator('span'))).toBeGreaterThanOrEqual(4.5)
    expect(await contrast(retry)).toBeGreaterThanOrEqual(4.5)
    const save = editor.getByRole('button', { name: '保存记录', exact: true })
    await expect(save).toBeDisabled()
    await fitsViewport(page)
    await page.screenshot({ path: info.outputPath('attachment-failed.png'), fullPage: true, animations: 'disabled' })
    await keyboardActivate(page, retry)
    await expect.poll(() => uploads.length).toBe(2)
    await expect(failed).toBeVisible()
    await expect(retry).toBeEnabled()
    await expect(save).toBeDisabled()
    await keyboardActivate(page, retry)
    await expect.poll(() => uploads.length).toBe(3)
    await expect(failed).toHaveCount(0)
    await expect(retry).toHaveCount(0)
    const download = editor.getByRole('button', { name: `下载附件 ${filename}`, exact: true })
    await expect(download).toBeVisible()
    await expect(editor.locator('[title]').filter({ hasText: filename })).toHaveAttribute('title', filename)
    await expect(save).toBeEnabled()
    await expectRecoveryFocus(page, info, 'attachment-recovered', 'dialog')
    await expect(editor.locator('#transaction-remark')).toHaveValue('家庭采购')
    expect(Number(await editor.locator('#transaction-amount').inputValue())).toBe(120)
    const observed = await page.evaluate(() => Promise.all((window as unknown as { t6UploadObservations: Promise<unknown>[] }).t6UploadObservations))
    expect(observed).toEqual(Array.from({ length: 3 }, () => ({
      bytes: [...Buffer.from(bytes)], name: filename, type: 'application/pdf', category: 'transactions', refId: 'transaction',
    })))
    if (browserName !== 'webkit') {
      for (const body of uploads) expect(body.includes(Buffer.from(bytes))).toBe(true)
    }
    await fitsViewport(page)
    await page.screenshot({ path: info.outputPath('attachment-recovered.png'), fullPage: true, animations: 'disabled' })
    expect(errors).toEqual([])
  })
}
