import { expect, test } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
import type { NetWorthDecisionPayload, NetWorthSnapshot } from '../src/modules/net-worth'

for (const status of [404, 409]) test(`inventory preserves the original request after renewal HTTP ${status}`, async ({ page }) => {
  const errors = await financeFixture(page, 'top', { clock: false })
  const profile = { id: 928, username: 'fixture', created_at: '2026-11-01T00:00:00Z' }
  const storageKey = `personal-ledger:inventory-pending:v1:${encodeURIComponent(`${profile.id}:${profile.created_at}`)}`
  const pending = {
    version: 1, kind: 'item', requestId: '40000000-0000-4000-8000-000000000001',
    body: { name: '保留的物品', spec: '', category_id: null, appearance: null,
      batch: { location: '', status: 'have', expires_on: '' } },
  }
  await page.addInitScript(({ storageKey, pending }) => sessionStorage.setItem(storageKey, JSON.stringify(pending)), { storageKey, pending })
  await page.route('**/api/v1/auth/profile', route => route.fulfill({ json: { code: 0, data: profile } }))
  const requests: unknown[] = []
  await page.route('**/api/v1/inventory/items', route => {
    requests.push(route.request().postDataJSON())
    return route.fulfill(requests.length === 1
      ? { status: 401, json: { code: 40102, message: 'fixture expired' } }
      : { status: 201, json: { code: 0, data: {
        id: 'new-item', ...pending.body, batches: [], version: 1, archived: false, barcode: '', need_restock: false, created_at: '', updated_at: '',
      } } })
  })
  await page.goto('/#/inventory')
  const confirm = page.getByRole('button', { name: '确认上次保存', exact: true })
  await expect(confirm).toBeEnabled()
  await page.route('**/api/v1/auth/refresh', route => route.fulfill({
    status, json: { code: status * 100, message: 'fixture renewal unavailable' },
  }))
  await confirm.click()
  await expect(page.getByText('登录续期暂时不可用，请稍后重试', { exact: true })).toBeVisible()
  expect(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!), storageKey)).toEqual(pending)
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(confirm).toHaveCount(0)
  expect(requests).toEqual([{ ...pending.body, request_id: pending.requestId }, { ...pending.body, request_id: pending.requestId }])
  expect(await page.evaluate(key => sessionStorage.getItem(key), storageKey)).toBeNull()
  expect(errors).toEqual([])
})

test('net worth confirmation survives closing, refreshing and a lost committed response', async ({ page }) => {
  const errors = await financeFixture(page, 'top', { clock: false })
  let current: NetWorthSnapshot = {
    contract_version: 1, scope: 'current_confirmed_financial', as_of: '2026-11-04',
    account_assets: 700, account_liabilities: 0, account_net_assets: 700,
    confirmed_receivable: 0, confirmed_payable: 0, confirmed_net_worth: 700,
    extended_net_worth: null, coverage: 'pending', pending_count: 1, account_component_count: 0,
    candidates: [{
      source_type: 'lending', source_id: 'loan', source_revision: 'a'.repeat(64), decision_revision: 0,
      title: '持久确认测试', side: 'asset', amount: 300, deleted: false, can_include: true, decision: 'pending',
    }], representation_targets: [],
  }
  const requests: NetWorthDecisionPayload[] = []
  await page.route('**/api/v1/net-worth', route => route.fulfill({ json: { code: 0, data: current } }))
  await page.route('**/api/v1/net-worth/decisions', async route => {
    requests.push(route.request().postDataJSON())
    current = {
      ...current, confirmed_receivable: 300, confirmed_net_worth: 1000,
      coverage: 'complete', extended_net_worth: 1000, pending_count: 0,
      candidates: [{ ...current.candidates[0]!, decision: 'include', decision_revision: 1 }],
    }
    if (requests.length === 1) return route.abort('failed')
    await route.fulfill({ json: { code: 0, data: current } })
  })
  await page.goto('/#/accounts')
  await page.getByRole('button', { name: '核对净值来源', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '核对净值来源' })
  await dialog.getByRole('button', { name: '核对 持久确认测试', exact: true }).click()
  await dialog.getByRole('radio', { name: '独立纳入', exact: true }).check()
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: '保存确认', exact: true }).click()
  await expect(dialog.getByRole('button', { name: '重试同一确认', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: '核对净值来源', exact: true }).click()
  await expect(dialog).toContainText('结果确认前不能生成新的确认')
  await expect(dialog.getByRole('button', { name: '核对 持久确认测试', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '重新加载并核对', exact: true }).click()
  await dialog.getByRole('button', { name: '重试同一确认', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(requests).toHaveLength(2)
  expect(requests[1]).toEqual(requests[0])
  expect(requests[1]).toEqual({
    source_type: 'lending', source_id: 'loan', source_revision: 'a'.repeat(64), expected_revision: 0, decision: 'include',
  })
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('personal-ledger:net-worth-decision:')))).toEqual([])
  expect(errors).toEqual([])
})

test('an obsolete unknown net-worth confirmation is retained after explicit reconciliation without another write', async ({ page }) => {
  const errors = await financeFixture(page, 'top', { clock: false })
  let revision = 'a'.repeat(64)
  const snapshot = (): NetWorthSnapshot => ({
    contract_version: 1, scope: 'current_confirmed_financial', as_of: '2026-11-04',
    account_assets: 700, account_liabilities: 0, account_net_assets: 700,
    confirmed_receivable: 0, confirmed_payable: 0, confirmed_net_worth: 700,
    extended_net_worth: null, coverage: 'pending', pending_count: 1, account_component_count: 0,
    candidates: [{
      source_type: 'lending', source_id: 'loan', source_revision: revision, decision_revision: 0,
      title: '已变化来源', side: 'asset', amount: 200, deleted: false, can_include: true, decision: 'pending',
    }], representation_targets: [],
  })
  const writes: NetWorthDecisionPayload[] = []
  await page.route('**/api/v1/net-worth', route => route.fulfill({ json: { code: 0, data: snapshot() } }))
  await page.route('**/api/v1/net-worth/decisions', route => {
    writes.push(route.request().postDataJSON())
    if (writes.length === 1) { revision = 'b'.repeat(64); return route.abort('failed') }
    return route.fulfill({ status: 409, json: { code: 40900, message: '来源已变化' } })
  })
  await page.goto('/#/accounts')
  await page.getByRole('button', { name: '核对净值来源', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '核对净值来源' })
  await dialog.getByRole('button', { name: '核对 已变化来源', exact: true }).click()
  await dialog.getByRole('radio', { name: '独立纳入', exact: true }).check()
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: '保存确认', exact: true }).click()
  await dialog.getByRole('button', { name: '重试同一确认', exact: true }).click()
  await dialog.getByRole('button', { name: '重新加载并核对', exact: true }).click()
  const finish = dialog.getByRole('button', { name: '保留旧记录，结束本次待确认', exact: true })
  await expect(finish).toBeDisabled()
  await dialog.getByRole('checkbox', { name: '我已核对当前来源，理解上次请求的历史结果仍未知。', exact: true }).check()
  await finish.click()
  await expect(dialog).not.toBeVisible()
  expect(writes).toHaveLength(2)
  expect(writes[1]).toEqual(writes[0])
  const records = await page.evaluate(() => ({
    pending: Object.keys(localStorage).filter(key => key.startsWith('personal-ledger:net-worth-decision:')),
    archives: Object.entries(localStorage).filter(([key]) => key.startsWith('personal-ledger:net-worth-reconciled:')).map(([, value]) => JSON.parse(value)),
  }))
  expect(records.pending).toEqual([])
  expect(records.archives).toHaveLength(1)
  expect(records.archives[0]).toMatchObject({ historicalOutcome: 'unknown', record: { attempt: 2, payload: writes[0] } })
  expect(errors).toEqual([])
})

test('a committed restore invalidates an open editor in another cooperating tab', async ({ page, context }) => {
  const errors = await financeFixture(page, 'top', { clock: false, contextRoutes: true })
  const second = await context.newPage()
  second.on('pageerror', error => errors.push(error.message))
  let writes = 0
  let restoreState = 'committed_pending'
  let statusReads = 0
  await context.route('**/api/v1/restore**', async route => {
    const request = route.request()
    const operation = request.method() === 'POST'
      ? request.headers()['x-restore-operation-id']
      : new URL(request.url()).pathname.split('/').pop()
    if (request.method() === 'POST') writes++
    else statusReads++
    await route.fulfill({ json: { code: 0, data: { operation_id: operation, state: restoreState } } })
  })
  await second.goto('/#/')
  await second.getByRole('button', { name: '记一笔', exact: true }).first().click()
  const editor = second.getByRole('dialog', { name: /记一笔|新增交易/ })
  await expect(editor).toBeVisible()
  await page.goto('/#/settings')
  await page.getByRole('button', { name: /恢复备份/ }).first().click()
  const dialog = page.getByRole('dialog', { name: '恢复备份', exact: true })
  await expect(dialog.getByRole('button', { name: '选择 JSON 备份文件', exact: true })).toBeEnabled()
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'synthetic.json', mimeType: 'application/json', buffer: Buffer.from('{"version":"2.9","transactions":[]}'),
  })
  await dialog.getByRole('button', { name: '开始恢复', exact: true }).click()
  await expect(editor).not.toBeVisible()
  await expect(second.getByRole('dialog', { name: '恢复备份', exact: true })).toContainText('账本已恢复，附件待恢复')
  await expect(dialog).toContainText('账本已恢复，附件待恢复')
  restoreState = 'completed'
  const previousReads = statusReads
  await dialog.getByRole('button', { name: '核对恢复结果', exact: true }).click()
  await expect(dialog).toContainText('恢复完成')
  await expect(second.getByRole('dialog', { name: '恢复备份', exact: true })).toContainText('恢复完成')
  expect(statusReads).toBeGreaterThan(previousReads)
  expect(writes).toBe(1)
  expect(errors).toEqual([])
  await second.close()
})

test('IndexedDB fallback prevents cross-tab preference writes while another transaction owns the guard', async ({ page, context }) => {
  test.skip(Boolean(process.env.LEDGER_WEB_E2E_DIST_DIR || process.env.LEDGER_WEB_E2E_ISOLATED), '该切片验证 Vite 主开发环境中的存储适配。')
  const errors = await financeFixture(page, 'top', { clock: false, contextRoutes: true })
  await context.addInitScript(() => Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined }))
  const second = await context.newPage()
  for (const tab of [page, second]) await tab.goto('/#/')
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open('personal-ledger-storage-guard', 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore('locks')
    opening.onerror = () => reject(opening.error)
    opening.onsuccess = () => {
      const database = opening.result
      const transaction = database.transaction('locks', 'readwrite')
      let held = true
      Object.assign(window, { releasePreferenceGuard: () => { held = false } })
      const poll = () => {
        transaction.objectStore('locks').get('test').onsuccess = () => { resolve(); if (held) poll() }
      }
      transaction.oncomplete = () => database.close()
      poll()
    }
  }))
  const partition = `synthetic-preference-${Date.now()}`
  try {
    for (const tab of [page, second]) await tab.evaluate(async key => {
      const source = '/src/platform/storage/writeLock.ts'
      const { withStorageWriteLock } = await import(source)
      Object.assign(window, { preferenceWrite: withStorageWriteLock(key, () => {
        localStorage.setItem(key, String(Number(localStorage.getItem(key) ?? '0') + 1))
      }) })
    }, partition)
    expect(await page.evaluate(key => localStorage.getItem(key), partition)).toBeNull()
  } finally {
    await page.evaluate(() => { (window as unknown as { releasePreferenceGuard: () => void }).releasePreferenceGuard() })
  }
  for (const tab of [page, second]) await tab.evaluate(async () => { await (window as unknown as { preferenceWrite: Promise<void> }).preferenceWrite })
  expect(await page.evaluate(key => localStorage.getItem(key), partition)).toBe('2')
  expect(errors).toEqual([])
  await second.close()
})
