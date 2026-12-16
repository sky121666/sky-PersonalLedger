import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const source = '只存在于识别原文的测试标记'
const entryKey = 'quick-entry:' + '9'.repeat(64)

async function start(page: Page, kind: 'ai' | 'adjustment', writes: Record<string, unknown>[]) {
  await page.setViewportSize({ width: 320, height: 568 })
  const errors = await financeFixture(page, 'rail', { clock: false })
  let recognitions = 0
  await page.route('**/api/v1/ai/quick-entry/recognize', async route => {
    recognitions++
    expect(route.request().postDataJSON().text).toContain(source)
    await route.fulfill({ json: { code: 0, data: {
      type: 'expense', currency: 'CNY', amount: '32.80', transaction_date: '2026-10-28',
      remark: '街角面馆', category_id: 'food', category_name: '餐饮', account_id: 'bank',
      confidence: .99, duplicate: false, warnings: [], auto_eligible: true, entry_key: entryKey,
    } } })
  })
  await page.route(kind === 'ai' ? '**/api/v1/transactions' : '**/api/v1/accounts/bank/adjustments', async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    const body = route.request().postDataJSON()
    writes.push(body)
    if (writes.length === 1) return route.abort('connectionreset')
    const data = kind === 'ai'
      ? { ...body, id: 'saved', user_id: 928 }
      : { account_id: 'bank', log_id: 'log', balance_before: 8800, difference: .29, balance_after: 8800.29 }
    await route.fulfill({ status: kind === 'ai' ? 201 : 200, json: { code: 0, data } })
  })
  if (kind === 'ai') {
    await page.goto('/#/transactions')
    await button(page, '记一笔').click()
    await button(page, '智能快记').click()
  } else {
    await page.goto('/#/accounts?account_id=bank')
    await button(page, '账户操作 日常银行卡').click()
    await page.getByRole('menuitem', { name: '余额校准' }).click()
  }
  return { errors, recognitions: () => recognitions }
}

async function journal(page: Page) {
  return page.evaluate(() => new Promise<string>((resolve, reject) => {
    const request = indexedDB.open('personal-ledger-transaction-drafts')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const get = db.transaction('records').objectStore('records').getAll()
      get.onsuccess = () => { db.close(); resolve(JSON.stringify(get.result)) }
      get.onerror = () => reject(get.error)
    }
  }))
}

for (const kind of ['ai', 'adjustment'] as const) {
  test(kind + ' recovers after losing the response and closing the tab, with no automatic replay', async ({ page, context }, info) => {
    const writes: Record<string, unknown>[] = []
    const initial = await start(page, kind, writes)
    const retry = kind === 'ai' ? '原样重试' : '重试原请求'
    if (kind === 'ai') {
      const dialog = page.getByRole('dialog', { name: '智能快记' })
      await dialog.getByRole('combobox').first().selectOption('provider')
      await dialog.getByRole('combobox').nth(1).selectOption('bank')
      await button(page, '文字').click()
      await dialog.locator('textarea').fill('街角面馆 32.80 元 ' + source)
      await dialog.getByRole('checkbox').check()
      await page.getByPlaceholder('例如 50.00').fill('50')
      await button(page, '发送识别并记账').click()
    } else {
      await page.getByLabel('实际余额').fill('8800.29')
      await page.getByLabel('校准原因').fill('核对合成余额')
      await button(page, '核对差额').click()
      await button(page, '确认校准').click()
    }
    await expect(button(page, retry)).toBeEnabled()
    expect(writes).toHaveLength(1)
    const id = kind === 'ai' ? entryKey : String(writes[0].request_id)
    expect(await journal(page)).toContain(id)
    expect(await journal(page)).not.toContain(source)
    expect(initial.recognitions()).toBe(kind === 'ai' ? 1 : 0)
    expect(initial.errors).toEqual([])
    const reopened = await context.newPage()
    await page.close()
    const next = await start(reopened, kind, writes)
    await expect(button(reopened, retry)).toBeEnabled()
    await expect(reopened.getByRole('dialog')).toContainText(kind === 'ai' ? '32.80' : '8800.29')
    expect(writes).toHaveLength(1)
    await reopened.screenshot({ path: info.outputPath(kind + '-recovery.png') })
    await button(reopened, retry).click()
    await expect(reopened.getByRole('dialog')).toHaveCount(0)
    expect(writes).toEqual([writes[0], writes[0]])
    expect(await journal(reopened)).not.toContain(id)
    expect(next.recognitions()).toBe(0)
    expect(next.errors).toEqual([])
  })
}

for (const conflict of [false, true]) {
  test('offline edit keeps attachments and ' + (conflict ? 'blocks a conflicting revision' : 'requires explicit review'), async ({ page, context }, info) => {
    await page.setViewportSize({ width: 320, height: 568 })
    const errors = await financeFixture(page, 'rail', { clock: false })
    const tx = {
      id: 'tx-1', user_id: 928, type: 'expense', amount: 12.34, account_id: 'bank', category_id: 'food',
      to_account_id: null, member_id: 'member', source: 'manual', tags: '["旅行"]',
      images: '["928/transactions/tx-1/a.jpg"]', edit_version: 'v1',
      transaction_date: '2026-10-09T08:09:10+08:00', remark: '合成早餐',
    }
    const writes: Record<string, unknown>[] = []
    await page.route('**/api/v1/transactions**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path === '/api/v1/transactions' && request.method() === 'GET') {
        return route.fulfill({ json: { code: 0, data: { list: [tx], total: 1, page: 1, page_size: 20 } } })
      }
      if (path !== '/api/v1/transactions/tx-1') return route.fallback()
      if (request.method() === 'PUT') {
        const update = request.postDataJSON()
        writes.push(update)
        Object.assign(tx, { amount: update.amount, remark: update.remark, edit_version: 'v2' })
      } else expect(request.method()).toBe('GET')
      await route.fulfill({ json: { code: 0, data: tx } })
    })
    await page.goto('/#/transactions')
    await expect(page.getByText('合成早餐').first()).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    const toolbar = page.locator('.transaction-toolbar')
    const controls = await toolbar.locator(':scope > button, :scope > .transaction-search').evaluateAll(nodes =>
      nodes.map(node => { const { y, width, height } = node.getBoundingClientRect(); return { y, width, height } }))
    expect(controls).toHaveLength(5)
    expect(controls.every(c => c.width >= 44 && c.height >= 44 && Math.abs(c.y - controls[0]!.y) < 2)).toBe(true)
    await page.screenshot({ path: info.outputPath('transactions-narrow.png') })
    await button(page, '离线查账').click()
    await button(page, '保留当前明细').click()
    const dialog = page.getByRole('dialog', { name: '离线查账' })
    await expect(dialog.locator('.local-row')).toBeEnabled()
    await context.setOffline(true)
    await dialog.getByLabel('搜索离线明细').fill('早餐')
    await dialog.locator('.local-row').click()
    await dialog.getByLabel('金额', { exact: true }).fill('18.05')
    await dialog.getByLabel('备注', { exact: true }).fill('自带餐具')
    await button(page, '返回离线明细').click()
    await button(page, '继续编辑').click()
    await button(page, '保存到本机').click()
    await expect(dialog).toContainText('仅保存在本机')
    expect(await journal(page)).not.toContain('a.jpg')
    if (conflict) Object.assign(tx, { edit_version: 'other', amount: 22.58 })
    await context.setOffline(false)
    expect(writes).toHaveLength(0)
    await button(page, '核对线上记录').click()
    await expect(dialog.getByText('线上', { exact: true })).toBeVisible()
    await dialog.screenshot({ path: info.outputPath('offline-comparison.png') })
    expect(writes).toHaveLength(0)
    if (conflict) {
      await expect(dialog).toContainText('线上版本已变化')
      await expect(button(page, '确认提交这一笔')).toHaveCount(0)
      await button(page, '放弃本机修改，采用线上记录').click()
      await expect(button(page, '确认放弃')).toBeEnabled()
      await button(page, '取消').click()
      await expect(dialog).toContainText('18.05')
      await button(page, '返回离线明细').click()
      await expect(dialog.locator('.local-row')).toContainText('待核对')
      expect(writes).toHaveLength(0)
    } else {
      await button(page, '确认提交这一笔').click()
      await expect(dialog).toContainText('已读回确认')
      expect(writes).toEqual([expect.objectContaining({
        amount: 18.05, remark: '自带餐具', expected_revision: 'v1', member_id: 'member',
        images: tx.images, tags: tx.tags, transaction_date: tx.transaction_date,
      })])
    }
    expect(errors).toEqual([])
  })
}

test('a restore that never arrived can only be closed after explicit server confirmation', async ({ page }, info) => {
  const id = '1ac5cfc3-88df-46a0-affa-c083a6dd5d88'
  const key = 'personal-ledger:restore:v1:' + encodeURIComponent('/api/v1:928')
  await page.setViewportSize({ width: 320, height: 568 })
  const errors = await financeFixture(page, 'rail', { clock: false })
  await page.addInitScript(({ key, id }) => localStorage.setItem(key, JSON.stringify({ id, filename: 'synthetic.json' })), { key, id })
  let cancellations = 0
  await page.route('**/api/v1/restore**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST') {
      expect(path).toBe('/api/v1/restore/' + id + '/cancel')
      expect(request.postData() || '').toBe('')
      cancellations++
    } else {
      expect(request.method()).toBe('GET')
      expect(path).toBe('/api/v1/restore/' + id)
    }
    await route.fulfill({ json: { code: 0, data: { operation_id: id, state: cancellations ? 'not_committed' : 'unknown' } } })
  })
  await page.goto('/#/settings')
  await page.getByRole('button', { name: /恢复备份/ }).first().click()
  await button(page, '终止未送达的恢复').click()
  await expect(button(page, '确认终止')).toBeEnabled()
  expect(cancellations).toBe(0)
  await page.screenshot({ path: info.outputPath('cancel-restore.png') })
  await button(page, '确认终止').click()
  await expect(button(page, '重新选择文件')).toBeVisible()
  expect(await page.evaluate(k => localStorage.getItem(k), key)).toContain(id)
  await button(page, '重新选择文件').click()
  await expect(button(page, '选择 JSON 备份文件')).toBeEnabled()
  expect(await page.evaluate(k => localStorage.getItem(k), key)).toBeNull()
  expect(cancellations).toBe(1)
  expect(errors).toEqual([])
})
