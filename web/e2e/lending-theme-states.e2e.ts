import { expect, type Locator, type Page, type Route } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'
import { THEME_IDS } from '../src/design-system/themes/contract'

test.use({ serviceWorkers: 'block', viewport: { width: 320, height: 850 } })
const origin = new URL(process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550').origin
const longName = 'LendingContactWithoutSpaces'.repeat(5)
const loan = { id: 'lending-theme', user_id: 928, type: 'lend_out', contact_name: longName,
  principal: 123456789012.34, current_balance: 98765432101.23, total_repaid: 24691356911.11,
  lend_date: '2026-10-01T10:00:00+08:00', due_date: '2026-10-27T10:00:00+08:00',
  is_settled: false, remark: 'LongRemark'.repeat(30), evidence: '', created_at: '', updated_at: '' }
const record = { id: 'record-theme', lending_id: loan.id, user_id: 928, type: 'repay', amount: 12345678901.23,
  record_date: '2026-10-20T10:00:00+08:00', transaction_id: 'linked-theme', account_id: 'bank',
  remark: 'ReceiptRemark'.repeat(20), evidence: '', created_at: '', updated_at: '' }
const linked = { id: 'linked-theme', type: 'income', amount: record.amount, account_id: 'bank',
  account: { id: 'bank', name: '账户Account'.repeat(20) }, transaction_date: record.record_date,
  spending_amount: 12345678901.23, edit_version: 'preserved-transaction-version', images: '', tags: '[]', remark: '关联交易' }
type Audit = Awaited<ReturnType<typeof setup>>
async function setup(page: Page) {
  const errors = await financeFixture(page, 'top', { contextRoutes: true })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const reads: string[] = [], writes: { method: string; path: string; raw: string | null }[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (!url.pathname.startsWith('/api/')) return
    if (request.method() === 'GET') reads.push(url.pathname)
    else if (url.pathname !== '/api/v1/auth/refresh') writes.push({ method: request.method(), path: url.pathname, raw: request.postData() })
  })
  async function handle(path: string, method: string, action: (route: Route) => Promise<void>) {
    await page.context().route(url => url.origin === origin && url.pathname === `/api/v1${path}`, async route => {
      if (route.request().method() !== method) return route.fallback()
      await action(route)
    })
  }
  const get = (path: string, data: unknown) => handle(path, 'GET', route => route.fulfill({ json: { code: 0, data } }))
  await get('/lendings', [loan, { ...loan, id: 'borrow', type: 'borrow_in', contact_name: '借入对象', due_date: '2026-10-30T10:00:00+08:00' },
    { ...loan, id: 'settled', contact_name: '已结清对象', is_settled: true, current_balance: 0, settled_at: '2026-10-26T10:00:00+08:00' }])
  await get('/lendings/summary', { total_lend_out: loan.principal, total_borrow_in: loan.principal,
    total_receivable: loan.current_balance, total_payable: loan.current_balance, net_lending: -12345678901.23,
    active_lend_out: 1, active_borrow_in: 1, settled_lend_out: 1, settled_borrow_in: 0 })
  await get(`/lendings/${loan.id}/records`, [record])
  await get('/transactions/linked-theme', linked)
  return { errors, reads, writes, get, handle }
}
async function preview(page: Page, theme: string, scheme: string) {
  await page.evaluate(({ theme, scheme }) => {
    const root = document.documentElement
    root.dataset.ledgerTheme = theme; root.dataset.ledgerScheme = scheme
    root.classList.toggle('dark', scheme === 'dark'); root.style.colorScheme = scheme
  }, { theme, scheme })
}
const storage = (page: Page) => page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }))
function card(page: Page) { return page.locator('div.group').filter({ has: page.getByRole('heading', { name: longName, exact: true }) }) }
async function fits(page: Page, scope: Locator) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  expect(await scope.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
}
async function fullTextFits(scope: Locator) {
  const samples: unknown[] = []
  for (const element of await scope.all()) {
    const geometry = await element.evaluate(el => {
      const range = document.createRange(); range.selectNodeContents(el)
      const box = el.getBoundingClientRect(), text = range.getBoundingClientRect()
      const clips: { node: string; overflow: number }[] = []
      let scrollableY = false
      for (let node: Element | null = el; node; node = node.parentElement) {
        const style = getComputedStyle(node), bounds = node.getBoundingClientRect()
        if (/hidden|clip|auto|scroll/.test(style.overflowX)) clips.push({ node: node.className,
          overflow: Math.max(bounds.left + node.clientLeft - text.left, text.right - bounds.left - node.clientLeft - node.clientWidth) })
        if (!scrollableY && /hidden|clip/.test(style.overflowY)) clips.push({ node: node.className,
          overflow: Math.max(bounds.top + node.clientTop - text.top, text.bottom - bounds.top - node.clientTop - node.clientHeight) })
        if (!scrollableY && /auto|scroll/.test(style.overflowY)) {
          clips.push({ node: node.className, overflow: Math.max(bounds.top + node.clientTop - node.scrollTop - text.top,
            text.bottom - bounds.top - node.clientTop + node.scrollTop - node.scrollHeight) })
          scrollableY = true
        }
      }
      // Glyph bounds may extend beyond a line box in Firefox/WebKit. That is
      // only clipping when an actual clipping/scrolling ancestor cuts them off.
      return { value: el.textContent, horizontal: Math.max(box.left - text.left, text.right - box.right, el.scrollWidth - el.clientWidth),
        lineBoxBottom: text.bottom - box.bottom, clips, box: box.toJSON(), text: text.toJSON() }
    })
    samples.push(geometry)
    expect(Math.max(geometry.horizontal, ...geometry.clips.map(clip => clip.overflow)), JSON.stringify(geometry)).toBeLessThanOrEqual(1)
  }
  await test.info().attach('full-text-geometry', { contentType: 'application/json', body: JSON.stringify(samples) })
}
// Include translucent ancestors and the selected control's sibling marker.
async function contrast(target: Locator, property = 'color') {
  return target.evaluate((element, property) => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgba = (color: string) => {
      canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1)
      return [...canvas.getImageData(0, 0, 1, 1).data]
    }
    const composite = (front: number[], back: number[]) => back.map((v, i) => front[i]! * front[3]! / 255 + v * (1 - front[3]! / 255))
    const luminance = (color: number[]) => color.map(v => v / 255 <= .04045 ? v / 255 / 12.92 : ((v / 255 + .055) / 1.055) ** 2.4)
      .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i]!, 0)
    const layers: number[][] = []
    for (let node: Element | null = property === 'background-color' ? element.parentElement : element; node; node = node.parentElement) {
      layers.unshift(rgba(getComputedStyle(node).backgroundColor))
      if (node === element && node.matches('[aria-pressed="true"]')) {
        const marker = node.parentElement!.querySelector('.finance-selection-marker')
        if (marker) layers.unshift(rgba(getComputedStyle(marker).backgroundColor))
      }
    }
    const background = layers.reduce((back, front) => composite(front, back), [255, 255, 255])
    const a = luminance(composite(rgba(getComputedStyle(element).getPropertyValue(property)), background)), b = luminance(background)
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
  }, property)
}
async function noSideEffects(audit: Audit) { expect(audit.errors).toEqual([]); expect(audit.writes).toEqual([]) }

test('四主题明暗320px长金额、借贷类型、进度与表单草稿保持可读', async ({ page }, info) => {
  test.setTimeout(90_000)
  const audit = await setup(page)
  await page.goto('/#/lendings')
  await expect(card(page)).toBeVisible()
  const before = await storage(page), readsBefore = [...audit.reads]
  const ratios: Record<string, number> = {}
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    await fits(page, card(page))
    await fullTextFits(page.locator('main .font-nums, main h3'))
    for (const target of [card(page).getByRole('heading'), card(page).getByText('逾期 1 天', { exact: true }),
      page.getByRole('button', { name: '记一笔借出', exact: true }), page.getByRole('button', { name: '借出', exact: true }),
      card(page).locator('.lending-avatar'), ...await page.locator('.lending-money').all()]) {
      const value = await contrast(target)
      ratios[`${theme}/${scheme}/${await target.innerText()}`] = value
      if (await target.evaluate(element => element.matches('.lending-avatar'))) {
        const rendered = await target.evaluate(element => {
          const style = getComputedStyle(element)
          return { text: element.textContent, color: style.color, background: style.backgroundColor,
            fontSize: style.fontSize, fontWeight: style.fontWeight,
            textRole: style.getPropertyValue('--ledger-text').trim(), linkRole: style.getPropertyValue('--ledger-link').trim(),
            subtleRole: style.getPropertyValue('--ledger-action-subtle').trim() }
        })
        await info.attach(`avatar-${theme}-${scheme}`, { contentType: 'application/json', body: JSON.stringify({ theme, scheme, ratio: value, ...rendered }) })
      }
      expect(value, `${theme}/${scheme}/${await target.innerText()}`).toBeGreaterThanOrEqual(4.5)
    }
    expect(await contrast(card(page).locator('.ledger-progress-fill'), 'background-color')).toBeGreaterThanOrEqual(3)
    await page.screenshot({ path: info.outputPath(`lending-${theme}-${scheme}.png`), fullPage: true, animations: 'disabled' })
    await info.attach(`card-${theme}-${scheme}`, { contentType: 'image/png', body: await card(page).screenshot({ animations: 'disabled' }) })
    await page.getByRole('button', { name: '借入', exact: true }).click()
    expect(await contrast(page.getByText('2 天后到期', { exact: true }))).toBeGreaterThanOrEqual(4.5)
    await page.getByRole('button', { name: '已结清', exact: true }).click()
    expect(await contrast(page.getByText('已结清 2026/10/26', { exact: true }))).toBeGreaterThanOrEqual(4.5)
    await page.getByRole('button', { name: '借出', exact: true }).click()
  }
  expect(audit.reads).toEqual(readsBefore)
  const add = page.getByRole('button', { name: '记一笔借出', exact: true })
  await add.click()
  const dialog = page.getByRole('dialog', { name: '记一笔借出', exact: true })
  await dialog.getByLabel('联系人姓名', { exact: true }).fill('未保存联系人')
  await dialog.getByLabel('借贷本金', { exact: true }).fill('321.59')
  await dialog.getByLabel('备注', { exact: true }).fill('未保存备注')
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    await expect(dialog.getByLabel('联系人姓名', { exact: true })).toHaveValue('未保存联系人')
    await expect(dialog.getByLabel('借贷本金', { exact: true })).toHaveValue('321.59')
    await expect(dialog.getByLabel('备注', { exact: true })).toBeFocused()
    expect(await contrast(dialog.getByRole('button', { name: '确认', exact: true }))).toBeGreaterThanOrEqual(4.5)
    await fits(page, dialog.locator('.finance-dialog-body'))
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden(); await expect(add).toBeFocused()
  expect(await storage(page)).toEqual(before)
  await noSideEffects(audit)
  await info.attach('contrast', { contentType: 'application/json', body: JSON.stringify(ratios) })
})

for (const scope of ['page', 'records', 'transaction'] as const) {
  for (const outcome of ['success', 'failure', 'move-away'] as const) {
    test(`${scope} 读取重试 ${outcome} 保留任务焦点与独立内容`, async ({ page }) => {
      const audit = await setup(page)
      const endpoint = scope === 'page' ? '/lendings' : scope === 'records' ? `/lendings/${loan.id}/records` : '/transactions/linked-theme'
      let attempts = 0
      let release!: () => void
      const gate = new Promise<void>(resolve => { release = resolve })
      await audit.handle(endpoint, 'GET', async route => {
        attempts++
        if (attempts === 2) await gate
        await route.fulfill(attempts === 1 || outcome === 'failure'
          ? { status: 503, json: { code: 50300, message: '模拟读取失败，请重试' } }
          : { json: { code: 0, data: scope === 'transaction' ? linked : [] } })
      })
      await page.goto('/#/lendings')
      if (scope !== 'page') {
        await card(page).getByRole('button', { name: '还款记录', exact: true }).click()
        if (scope === 'transaction') await page.getByRole('button', { name: '查看关联交易', exact: true }).click()
      }
      const dialog = page.getByRole('dialog', { name: '还款记录', exact: true })
      const label = scope === 'page' ? '重新加载' : scope === 'records' ? '重新加载还款记录' : '重新加载关联交易'
      const retry = page.getByRole('button', { name: label, exact: true })
      await expect(retry).toBeVisible()
      await retry.focus(); await retry.press('Enter')
      await expect(page.getByRole('status').filter({ hasText: /正在.*加载/ }).first()).toBeVisible()
      const away = scope === 'page' ? page.getByRole('button', { name: '记一笔借入', exact: true })
        : dialog.getByRole('button', { name: '关闭还款记录', exact: true })
      if (outcome === 'move-away') await away.focus()
      release()
      if (outcome === 'failure') {
        await expect(retry).toBeEnabled()
        await expect(retry).toBeFocused()
      } else {
        if (scope === 'transaction') await expect(dialog.getByRole('region', { name: '关联交易详情' })).toContainText('计入消费')
        else await expect(page.getByText(scope === 'page' ? '暂无借出记录' : '暂无逐笔记录', { exact: true })).toBeVisible()
        if (outcome === 'move-away') await expect(away).toBeFocused()
        else await expect(page.getByRole('region', { name: scope === 'page' ? '借贷记录' : scope === 'records' ? '逐笔还款记录' : '关联交易详情', exact: true })).toBeFocused()
      }
      if (scope === 'transaction') await expect(dialog.locator('article')).toHaveCount(1)
      expect(attempts).toBe(2)
      await noSideEffects(audit)
    })
  }
}

test('删除等待和失败跨主题保持可见、禁止重复提交并可取消重开', async ({ page }) => {
  const audit = await setup(page)
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await audit.handle(`/lendings/${loan.id}`, 'DELETE', async route => {
    await gate
    await route.fulfill({ status: 503, json: { code: 50300, message: '模拟删除失败，请稍后重试' } })
  })
  await page.goto('/#/lendings')
  const remove = card(page).getByRole('button', { name: `删除借款 ${longName}`, exact: true })
  await remove.click()
  const dialog = page.getByRole('dialog', { name: '确认删除', exact: true })
  await dialog.getByRole('button', { name: '删除', exact: true }).click()
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    await expect(dialog.getByRole('button', { name: '删除中…', exact: true })).toBeDisabled()
    await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeDisabled()
    await page.keyboard.press('Escape'); await expect(dialog).toBeVisible()
  }
  expect(audit.writes).toHaveLength(1)
  release()
  await expect(dialog.getByRole('alert')).toContainText('模拟删除失败')
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    expect(await contrast(dialog.getByRole('alert'))).toBeGreaterThanOrEqual(4.5)
    await fits(page, dialog)
  }
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(remove).toBeFocused()
  await remove.click()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  expect(audit.writes).toHaveLength(1); expect(audit.errors).toEqual([])
})

test('还款记录和关联交易四主题明暗长金额、凭证预览下载与键盘返回', async ({ page }, info) => {
  const audit = await setup(page)
  // WebKit routes browser-local object URLs through interception. This permits
  // only same-origin GET blobs in this receipt test; no API request is released.
  await page.context().route(url => url.protocol === 'blob:' && url.origin === origin, route =>
    route.request().method() === 'GET' ? route.continue() : route.fallback())
  const receipt = '/uploads/lendings/928/t6-lending.png'
  await audit.get(`/lendings/${loan.id}/records`, [{ ...record, evidence: JSON.stringify([receipt]) }])
  await audit.get('/transactions/linked-theme', { ...linked, images: JSON.stringify([receipt]) })
  const downloadedPaths: string[] = []
  await audit.handle('/upload/download', 'GET', async route => {
    downloadedPaths.push(new URL(route.request().url()).searchParams.get('path') || '')
    await route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9d0AAAAASUVORK5CYII=', 'base64') })
  })
  await page.goto('/#/lendings')
  const trigger = card(page).getByRole('button', { name: '还款记录', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '还款记录', exact: true })
  const previewButton = dialog.getByRole('button', { name: '预览附件 t6-lending.png', exact: true })
  await previewButton.click()
  const previewDialog = page.getByRole('dialog', { name: '附件预览', exact: true })
  await expect(previewDialog.getByRole('img', { name: '凭证图片预览' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(previewDialog).toBeHidden()
  await expect(dialog).toBeVisible()
  await expect(previewButton).toBeFocused()
  const download = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '下载附件 t6-lending.png', exact: true }).click()
  expect(await (await download).failure()).toBeNull()
  expect(downloadedPaths.every(path => path === receipt)).toBe(true)
  await dialog.getByRole('button', { name: '查看关联交易', exact: true }).click()
  const detail = dialog.getByRole('region', { name: '关联交易详情', exact: true })
  await expect(detail).toContainText('计入消费 ¥12,345,678,901.23')
  await expect(dialog.getByRole('button', { name: /移除附件|上传凭证/ })).toHaveCount(0)
  const readsBefore = [...audit.reads], storageBefore = await storage(page)
  for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
    await preview(page, theme, scheme)
    await fits(page, dialog.locator('.finance-dialog-body'))
    await fullTextFits(dialog.locator('.font-nums'))
    for (const target of [dialog.locator('article > p').first(), detail.locator('.finance-muted').first(), detail.locator('.font-nums').last()]) {
      expect(await contrast(target)).toBeGreaterThanOrEqual(4.5)
    }
    await info.attach(`receipt-${theme}-${scheme}`, { contentType: 'image/png', body: await dialog.screenshot({ animations: 'disabled' }) })
  }
  expect(audit.reads).toEqual(readsBefore); expect(await storage(page)).toEqual(storageBefore)
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(trigger).toBeFocused()
  await noSideEffects(audit)
})

for (const kind of ['creation', 'repayment'] as const) {
  test(`${kind} 待确认跨主题、关闭与刷新保持原key/version/payload并只显式重试`, async ({ page }) => {
    const audit = await setup(page)
    const endpoint = kind === 'creation' ? '/lendings' : `/lendings/${loan.id}/repay`
    const key = kind === 'creation' ? 'personal-ledger:lending-creation-write:v1:928' : `personal-ledger:pending-repayment:v1:lending:${loan.id}`
    const attempts: { version: number; key: string; attempt: number; payload: unknown }[] = []
    await audit.handle(endpoint, 'POST', async route => {
      attempts.push(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), key))
      await route.fulfill(attempts.length === 1
        ? { status: 503, json: { code: 50300, message: '模拟结果待确认' } }
        : { json: { code: 0, data: loan } })
    })
    await page.goto('/#/lendings')
    if (kind === 'creation') await page.getByRole('button', { name: '记一笔借出', exact: true }).click()
    else await card(page).getByRole('button', { name: '还款', exact: true }).click()
    const title = kind === 'creation' ? '记一笔借出' : '记录还款'
    const dialog = page.getByRole('dialog', { name: title, exact: true })
    if (kind === 'creation') await dialog.getByLabel('联系人姓名', { exact: true }).fill('待确认联系人')
    const amount = dialog.getByLabel(kind === 'creation' ? '借贷本金' : '还款金额', { exact: true })
    await amount.fill('123.45')
    await dialog.getByRole('button', { name: kind === 'creation' ? '确认' : '确认还款', exact: true }).click()
    const retryLabel = kind === 'creation' ? '重试确认结果' : '确认上次还款结果'
    await expect(dialog.getByRole('button', { name: retryLabel, exact: true })).toBeEnabled()
    await expect(amount).toBeDisabled()
    const raw = await page.evaluate(key => sessionStorage.getItem(key), key)
    expect(JSON.parse(raw!)).toMatchObject({ version: 1, attempt: 1 })
    const readsBefore = [...audit.reads]
    for (const theme of THEME_IDS) for (const scheme of ['light', 'dark']) {
      await preview(page, theme, scheme)
      await expect(amount).toHaveValue('123.45'); await expect(amount).toBeDisabled()
      await fits(page, dialog.locator('.finance-dialog-body'))
      expect(await page.evaluate(key => sessionStorage.getItem(key), key)).toBe(raw)
    }
    expect(audit.reads).toEqual(readsBefore); expect(audit.writes).toHaveLength(1)
    await page.keyboard.press('Escape'); await expect(dialog).toBeHidden()
    await page.reload()
    await page.getByRole('button', { name: kind === 'creation' ? '继续确认新建借贷' : '确认上次还款结果', exact: true }).click()
    await expect(amount).toHaveValue('123.45'); await expect(amount).toBeDisabled()
    expect(await page.evaluate(key => sessionStorage.getItem(key), key)).toBe(raw)
    await dialog.getByRole('button', { name: retryLabel, exact: true }).click()
    await expect(dialog).toBeHidden()
    expect(audit.writes).toHaveLength(2)
    expect(audit.writes[1]).toEqual(audit.writes[0])
    expect(attempts[1]).toMatchObject({ version: 1, key: attempts[0]!.key, payload: attempts[0]!.payload, attempt: 2 })
    expect(await page.evaluate(key => sessionStorage.getItem(key), key)).toBeNull()
    expect(audit.errors).toEqual([])
  })
}

for (const width of [320, 390, 768, 1440]) {
  test(`${width}px长内容与200%文字完整显示，分段键盘不改变财务数据`, async ({ page }) => {
    const audit = await setup(page)
    await page.setViewportSize({ width, height: 850 })
    await page.goto('/#/lendings')
    await expect(card(page)).toBeVisible()
    await page.locator('main .font-nums, main h3').evaluateAll(elements => {
      for (const element of elements) (element as HTMLElement).style.fontSize = `${parseFloat(getComputedStyle(element).fontSize) * 2}px`
    })
    await fits(page, card(page)); await fullTextFits(page.locator('main .font-nums, main h3'))
    const tab = page.getByRole('button', { name: '借出', exact: true })
    await tab.focus(); await tab.press('ArrowRight')
    await expect(page.getByRole('button', { name: '借入', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('heading', { name: '借入对象', exact: true })).toBeVisible()
    await page.keyboard.press('End')
    await expect(page.getByRole('button', { name: '已结清', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: '还款', exact: true })).toHaveCount(0)
    await page.keyboard.press('Home')
    await expect(tab).toBeFocused(); await expect(card(page)).toBeVisible()
    await noSideEffects(audit)
  })
}
