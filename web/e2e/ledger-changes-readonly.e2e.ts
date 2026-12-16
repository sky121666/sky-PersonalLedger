import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

async function setup(page: Page, width = 360) {
  await page.setViewportSize({ width, height: width === 320 ? 568 : 800 })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  const errors = await financeFixture(page, 'rail', { clock: false })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const writes: Record<string, unknown>[] = []
  return { button, errors, writes }
}

test('phone exchange fills the exact yuan amount and preserves the typed note', async ({ page }) => {
  const { button, errors } = await setup(page, 320)
  await page.goto('/#/transactions')
  await button('记一笔').click()
  const note = page.locator('#transaction-remark')
  await note.fill('出差')
  await button('外币折算').click()
  const dialog = page.getByRole('dialog', { name: '外币折算' })
  await dialog.getByLabel('原币金额').fill('12.50')
  await dialog.getByLabel(/汇率/).fill('7.2356')
  await expect(dialog).toContainText('人民币 ¥90.45')
  await button('填入人民币').click()
  await expect(page.locator('#transaction-amount')).toHaveValue('90.45')
  await expect(note).toHaveValue('出差 【折算 USD 12.50 × 7.2356 CNY】')
  expect(errors).toEqual([])
})

test('phone filter bookmark requires a manual restore and leaves out keywords', async ({ page }) => {
  const { button, errors } = await setup(page, 320)
  await page.goto('/#/transactions?type=expense&keyword=fixture')
  await button('筛选书签').click()
  await button('保存筛选').click()
  await expect(page.getByRole('dialog')).toContainText('已保存到本机')
  await page.goto('/#/transactions')
  await page.reload()
  await expect(button('筛选书签')).toBeVisible()
  await expect(page).not.toHaveURL(/type=expense/)
  await button('筛选书签').click()
  await button('恢复筛选').click()
  await expect(page).toHaveURL(/type=expense/)
  await expect(page).not.toHaveURL(/keyword|fixture/)
  expect(errors).toEqual([])
})

test('conflict on a reviewed batch deletion keeps selection and requires another review', async ({ page }) => {
  const { button, writes, errors } = await setup(page, 320)
  await page.route('**/api/v1/transactions/batch-delete', async route => {
    writes.push(route.request().postDataJSON())
    await route.fulfill({ status: 409, json: { code: 40914, message: 'fixture' } })
  })
  await page.goto('/#/transactions')
  await button('多选').click()
  const chosen = page.getByLabel('勾选 家庭采购')
  await chosen.check()
  await button('批量删除').click()
  await expect(page.getByRole('dialog')).toContainText('家庭采购')
  expect(writes).toEqual([])
  await button('确认删除 1 笔').click()
  await expect(page.getByRole('dialog')).toContainText('整批未删除')
  await expect(button('确认删除 1 笔')).toHaveCount(0)
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()
  await expect(chosen).toBeChecked()
  expect(writes).toEqual([{ ids: ['transaction'], expected_revisions: { transaction: 'fixture-transaction-version-1' } }])
  expect(errors).toEqual([])
})

for (const link of [false, true]) test(link
  ? 'links a payment to a matching manual entry without charging twice'
  : 'payment bill requires a destination and reports zero created after an overlapping commit', async ({ page }, info) => {
  const { button, errors } = await setup(page, 320)
  const changes: string[] = []
  const row = { row: 2, type: 'expense', amount: 12.5, transaction_date: '2026-10-28',
    account: '日常银行卡', category: '餐饮', valid: true, duplicate: false, warnings: ['已跳过 1 条退款记录'] }
  const preview = { id: 'fixture', filename: 'fixture.csv', format: 'wechat', status: 'previewed',
    total_rows: 1, valid_rows: 1, invalid_rows: 0, duplicate_rows: 0, created_rows: 0, rolled_back_rows: 0,
    created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86400000).toISOString(), rows: [row], rows_truncated: false }
  await page.route('**/api/v1/imports/transactions**', async route => {
    const req = route.request()
    const pathname = new URL(req.url()).pathname
    if (req.method() === 'GET' && pathname.endsWith('/reconciliation')) {
      return route.fulfill({ json: { code: 0, data: {
        id: preview.id, revision: 'checked', total: 1, offset: 0, review_rows: link ? 1 : 0,
        duplicate_rows: link ? 0 : 1, new_rows: 0, invalid_rows: 0,
        rows: [{ ...row, remark: '早市早餐', state: link ? 'review' : 'duplicate', matches: link
          ? [{ id: 'manual', amount: row.amount, account: row.account, transaction_date: row.transaction_date, remark: '早餐', linkable: true }]
          : [] }],
      } } })
    }
    if (req.method() === 'GET') return route.fulfill({ json: { code: 0, data: { list: [] } } })
    changes.push(pathname)
    if (pathname.endsWith('/preview')) {
      expect(req.headers()['content-type']).toContain('multipart/form-data')
      return route.fulfill({ json: { code: 0, data: preview } })
    }
    expect(pathname).toBe('/api/v1/imports/transactions/fixture/reconciliation')
    expect(req.postDataJSON()).toEqual({ revision: 'checked',
      decisions: link ? [{ row: 2, action: 'link', transaction_id: 'manual' }] : [] })
    return route.fulfill({ json: { code: 0, data: { ...preview, status: 'committed',
      duplicate_rows: link ? 0 : 1, linked_rows: link ? 1 : 0, rows: [{ ...row, duplicate: !link }] } } })
  })
  await page.goto('/#/settings')
  await button('交易导入').click()
  const dialog = page.getByRole('dialog', { name: '交易导入', exact: true })
  await button('微信支付 / 支付宝').click()
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'fixture.csv', mimeType: 'text/csv', buffer: Buffer.from('synthetic payment bill'),
  })
  await expect(button('生成预览')).toBeDisabled()
  await dialog.getByLabel('目标账户').selectOption('bank')
  await button('生成预览').click()
  await expect(dialog).toContainText('微信支付 · 目标账户 日常银行卡')
  await expect(dialog).toContainText('已跳过 1 条退款记录')
  expect(changes).toEqual(['/api/v1/imports/transactions/preview'])
  await button('逐笔对账').click()
  if (link) {
    await expect(button('核对提交明细')).toHaveCount(0)
    await dialog.getByRole('radio', { name: /关联已有/ }).check()
    const next = (await button('核对提交明细').boundingBox())!
    const discard = (await button('放弃选择并返回预览').boundingBox())!
    expect(Math.max(Math.abs(next.x - discard.x) - (next.x < discard.x ? next.width : discard.width),
      Math.abs(next.y - discard.y) - (next.y < discard.y ? next.height : discard.height))).toBeGreaterThanOrEqual(8)
    await page.screenshot({ path: info.outputPath('bill-link.png') })
  }
  await button('核对提交明细').click()
  expect(changes).toHaveLength(1)
  await button('确认提交').click()
  await expect(dialog).toContainText(link ? '对账完成，未新增交易。' : '未新增交易，已跳过重复记录。')
  await expect(button('撤销本次导入')).toHaveCount(0)
  await expect(button('逐笔对账')).toHaveCount(0)
  expect(changes).toHaveLength(2)
  await page.screenshot({ path: info.outputPath('bill-zero-created.png') })
  expect(errors).toEqual([])
})

test('a due bill advances only after explicit confirmation from the templates page', async ({ page }, info) => {
  const { button, errors, writes } = await setup(page, 320)
  let rule = { id: 'bill1', name: '早餐月卡', amount: 88.3, account_id: 'bank', category_id: 'food',
    frequency: 'monthly', start_date: '2026-09-30', next_date: '2026-10-30', is_active: true, due: true,
    remark: '', type: 'expense', revision: 'original' }
  await page.route('**/api/v1/recurring**', async route => {
    const r = route.request()
    if (r.method() === 'GET') return route.fulfill({ json: { code: 0, data: { today: '2026-10-31', list: [rule] } } })
    expect(new URL(r.url()).pathname).toBe('/api/v1/recurring/bill1/act')
    writes.push(r.postDataJSON())
    rule = { ...rule, next_date: '2026-11-30', due: false, revision: 'advanced' }
    return route.fulfill({ json: { code: 0, data: rule } })
  })
  await page.goto('/#/templates')
  await page.getByRole('button', { name: /周期账单/ }).click()
  await button('确认入账').click()
  await expect(page.getByRole('dialog')).toContainText('日常银行卡')
  await page.screenshot({ path: info.outputPath('due-bill.png') })
  expect(writes).toHaveLength(0)
  await button('确认记入账本').click()
  await expect(page.getByText(/下次.*2026-11-30/)).toBeVisible()
  expect(writes).toEqual([{ action: 'confirm', expected_revision: 'original' }])
  expect(errors).toEqual([])
})

test('account reconciliation previews the exact difference and never posts ordinary income', async ({ page }, info) => {
  const { button, errors, writes } = await setup(page)
  await page.route('**/api/v1/accounts/bank/adjustments', async route => {
    writes.push(route.request().postDataJSON())
    await route.fulfill({ json: { code: 0, data: { account_id: 'bank', log_id: 'log', balance_before: 8800, difference: .29, balance_after: 8800.29 } } })
  })
  await page.goto('/#/accounts?account_id=bank')
  await button('账户操作 日常银行卡').click()
  await page.getByRole('menuitem', { name: '余额校准' }).click()
  await page.getByLabel('实际余额').fill('8800.29')
  await page.getByLabel('校准原因').fill('核对月末余额')
  await button('核对差额').click()
  await expect(page.getByRole('dialog')).toContainText('+0.29')
  await page.screenshot({ path: info.outputPath('balance-check.png') })
  expect(writes).toHaveLength(0)
  await button('确认校准').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(writes).toEqual([{ expected_balance: 8800, actual_balance: 8800.29, reason: '核对月末余额', request_id: expect.any(String) }])
  expect(errors).toEqual([])
})

test('batch category change reviews affected rows and uses their revisions', async ({ page }, info) => {
  const { button, errors, writes } = await setup(page, 320)
  await page.route('**/api/v1/transactions/batch-update', async route => {
    writes.push(route.request().postDataJSON())
    await route.fulfill({ json: { code: 0, data: { updated: 1 } } })
  })
  await page.goto('/#/transactions')
  await button('多选').click()
  await page.getByLabel('勾选 家庭采购').check()
  await button('批量修改').click()
  await page.getByRole('dialog').getByRole('combobox').nth(1).selectOption('travel')
  await button('核对修改').click()
  await expect(page.getByRole('dialog')).toContainText('家庭采购')
  await page.screenshot({ path: info.outputPath('batch-review.png') })
  expect(writes).toHaveLength(0)
  await button('确认修改').click()
  await expect(button('多选')).toBeVisible()
  expect(writes).toEqual([{ items: [{ id: 'transaction', expected_revision: expect.any(String) }], category_id: 'travel' }])
  expect(errors).toEqual([])
})

test('two intentionally identical offline purchases sync exactly once each after reconnect', async ({ page }) => {
  const { button, errors, writes } = await setup(page)
  await page.route(url => url.pathname === '/api/v1/transactions', async route => {
    const r = route.request()
    if (r.method() !== 'POST') return route.fallback()
    const data = r.postDataJSON()
    writes.push(data)
    await route.fulfill({ status: 201, json: { code: 0, data: { ...data, id: 'created-' + writes.length, user_id: 928, edit_version: 'version' } } })
  })
  await page.goto('/#/transactions')
  await expect(button('多选')).toBeVisible()
  await button('记一笔').click()
  await expect(button('选择餐饮分类')).toBeEnabled()
  await page.context().setOffline(true)
  for (let i = 1; i <= 2; i++) {
    if (i === 2) await button('记一笔').click()
    await page.locator('#transaction-amount').fill('5.29')
    await button('选择餐饮分类').click()
    await button('保存到待同步').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText(new RegExp(i + ' 笔待同步'))).toBeVisible()
  }
  expect(writes).toHaveLength(0)
  await page.context().setOffline(false)
  await expect.poll(() => writes.length).toBe(2)
  await expect(page.locator('.transaction-draft-shelf')).toHaveCount(0)
  expect(writes[0]?.idempotency_key).toBeTruthy()
  expect(writes[0]?.idempotency_key).not.toEqual(writes[1]?.idempotency_key)
  expect(errors).toEqual([])
})
