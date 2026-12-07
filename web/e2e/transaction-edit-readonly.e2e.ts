import { expect, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'

// Uses playwright.config.ts baseURL (this local run supplies 30550). All API
// requests are intercepted; no request is forwarded to the live ledger.
test.use({ serviceWorkers: 'block' })

async function fixture(page: Page, missingVersion = false, retiredCategory = false) {
  const mutations: Record<string, unknown>[] = []
  const unexpected: string[] = []
  let detailReads = 0
  let failReload = false
  const account = { id: 'cash', name: '冲突测试账户', type: 'cash', initial_balance: 100, current_balance: 90, is_archived: false }
  const category = { id: 'food', name: '餐饮', type: 'expense', icon: 'utensils', color: '#007aff' }
  const transaction = { id: 'edit-fixture', type: 'expense', amount: 10, account_id: account.id, account, category_id: category.id, category, transaction_date: '2026-10-31T10:00:00+08:00', remark: '编辑冲突测试', source: 'manual', images: '["901/transactions/edit-fixture/original.pdf"]', tags: '[]' }
  const detail = retiredCategory ? { ...transaction, category_id: 'retired-breakfast', category: { ...category, id: 'retired-breakfast', name: '历史早餐' } } : transaction
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (!url.pathname.startsWith('/api/')) {
      if (request.method() === 'GET') return route.fallback()
      unexpected.push(`${request.method()} ${url.pathname}`)
      return route.abort()
    }
    const path = url.pathname.replace('/api/v1', '')
    if (path === '/transactions/edit-fixture' && request.method() === 'PUT') {
      mutations.push(request.postDataJSON())
      const conflict = !retiredCategory && mutations.length === 1
      return route.fulfill({ status: conflict ? 409 : 200, json: conflict
        ? { code: 40914, message: '交易已变化，本次未保存' }
        : { code: 0, data: { ...transaction, ...request.postDataJSON(), edit_version: 'latest-saved' } } })
    }
    let data: unknown
    if (path === '/auth/refresh') data = { access_token: 'transaction-edit-fixture-token', expires_in: 3600 }
    else if (request.method() !== 'GET') {
      unexpected.push(`${request.method()} ${path}`)
      return route.abort()
    } else if (path === '/auth/status') data = { initialized: true }
    else if (path === '/auth/profile') data = { id: 901, username: '只读编辑测试' }
    else if (path === '/accounts') data = { list: [account], total_assets: 90, total_liabilities: 0, net_assets: 90 }
    else if (path === '/categories') data = { list: [category] }
    else if (path === '/family/members' || path === '/tags') data = []
    else if (path === '/transactions') data = { list: [transaction], total: 1, page: 1, page_size: 20 }
    else if (path === '/transactions/edit-fixture') {
      detailReads++
      if (failReload) return route.fulfill({ status: 503, json: { code: 50300, message: '模拟重新读取失败' } })
      data = { ...detail, ...(detailReads > 1 ? { amount: 35, remark: '其他窗口已更正' } : {}), ...(missingVersion ? {} : { edit_version: detailReads === 1 ? 'original-version' : 'latest-version' }) }
    } else {
      unexpected.push(`${request.method()} ${path}`)
      return route.abort()
    }
    await route.fulfill({ json: { code: 0, data } })
  })
  await page.goto('/#/transactions')
  await page.getByRole('button', { name: '查看交易 编辑冲突测试', exact: true }).click()
  return { mutations, unexpected, reads: () => detailReads, setFailReload: (value: boolean) => { failReload = value } }
}

for (const width of [390, 834, 1440]) {
 for (const theme of ['light', 'dark'] as const) {
  test(`conflict preserves draft and reload is explicit at ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: theme })
    const state = await fixture(page)
    await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), theme === 'dark')
    const dialog = page.getByRole('dialog', { name: '编辑交易', exact: true })
    await expect(dialog.locator('#transaction-amount')).toHaveValue('10')
    await dialog.locator('#transaction-remark').fill('必须保留的旧草稿')
    await dialog.getByRole('button', { name: '保存记录', exact: true }).click()
    await expect(dialog.getByRole('alert')).toContainText('草稿仍保留')
    const remark = dialog.locator('#transaction-remark')
    await expect(remark).toHaveValue('必须保留的旧草稿')
    await expect(remark).toBeEnabled()
    await remark.focus()
    await expect(remark).toBeFocused()
    await remark.press('ControlOrMeta+A')
    expect(await remark.evaluate((input: HTMLInputElement) => input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0))).toBe('必须保留的旧草稿')
    await remark.press('Enter')
    await expect(dialog.getByText('original.pdf', { exact: true })).toBeVisible()
    await expect(dialog.getByRole('button', { name: '保存记录', exact: true })).toBeDisabled()
    expect(state.mutations).toEqual([expect.objectContaining({ expected_revision: 'original-version', amount: 10, remark: '必须保留的旧草稿' })])
    expect(state.reads()).toBe(1)
    await page.screenshot({ path: info.outputPath(`conflict-${width}-${theme}.png`), fullPage: true })
    state.setFailReload(true)
    await dialog.getByRole('button', { name: '放弃当前草稿，重新读取', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '放弃当前草稿，重新读取', exact: true })).toBeEnabled()
    await expect(dialog.locator('#transaction-remark')).toHaveValue('必须保留的旧草稿')
    await expect(dialog.locator('#transaction-remark')).toBeEnabled()
    await expect(dialog.getByRole('button', { name: '保存记录', exact: true })).toBeDisabled()
    state.setFailReload(false)
    await dialog.getByRole('button', { name: '放弃当前草稿，重新读取', exact: true }).click()
    await expect(dialog.locator('#transaction-amount')).toHaveValue('35')
    await expect(dialog.locator('#transaction-remark')).toHaveValue('其他窗口已更正')
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await dialog.locator('#transaction-remark').fill('基于最新版本的更正')
    await dialog.getByRole('button', { name: '保存记录', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(state.mutations[1]).toMatchObject({ expected_revision: 'latest-version', amount: 35 })
    expect(state.unexpected).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
  test(`attachment removal stays a draft on conflict at ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: theme })
    const state = await fixture(page)
    await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), theme === 'dark')
    const dialog = page.getByRole('dialog', { name: '编辑交易', exact: true })
    await dialog.getByRole('button', { name: '移除附件 original.pdf', exact: true }).click()
    await dialog.locator('#transaction-remark').fill('附件移除尚未保存')
    await dialog.getByRole('button', { name: '保存记录', exact: true }).click()
    await expect(dialog.getByRole('alert')).toContainText('草稿仍保留')
    await expect(dialog.getByText('original.pdf', { exact: true })).toHaveCount(0)
    await expect(dialog.locator('#transaction-remark')).toHaveValue('附件移除尚未保存')
    await expect(dialog.getByRole('button', { name: '保存记录', exact: true })).toBeDisabled()
    expect(state.mutations).toEqual([expect.objectContaining({ images: '[]', expected_revision: 'original-version' })])
    expect(state.reads()).toBe(1)
    expect(state.unexpected).toEqual([]) // In particular no DELETE /upload.
    await page.screenshot({ path: info.outputPath(`attachment-conflict-${width}-${theme}.png`), fullPage: true })
    state.setFailReload(true)
    await dialog.getByRole('button', { name: '放弃当前草稿，重新读取', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '放弃当前草稿，重新读取', exact: true })).toBeEnabled()
    await expect(dialog.locator('#transaction-remark')).toHaveValue('附件移除尚未保存')
    await expect(dialog.getByText('original.pdf', { exact: true })).toHaveCount(0)
    state.setFailReload(false)
    await dialog.getByRole('button', { name: '放弃当前草稿，重新读取', exact: true }).click()
    await expect(dialog.getByText('original.pdf', { exact: true })).toBeVisible()
    await expect(dialog.locator('#transaction-remark')).toHaveValue('其他窗口已更正')
    expect(state.unexpected).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
  test(`retired category name and ID survive note and amount edits at ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: theme })
    const state = await fixture(page, false, true)
    await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), theme === 'dark')
    const dialog = page.getByRole('dialog', { name: '编辑交易', exact: true })
    await expect(dialog.getByLabel('当前保留分类')).toContainText('历史早餐')
    await expect(dialog.getByLabel('当前保留分类')).toContainText('已停用或不可用')
    await expect(dialog.getByRole('button', { name: '选择历史早餐分类', exact: true })).toHaveCount(0)
    await dialog.locator('#transaction-remark').fill('只更正历史备注')
    await dialog.locator('#transaction-amount').fill('18.5')
    await page.screenshot({ path: info.outputPath(`retired-category-${width}-${theme}.png`), fullPage: true })
    await dialog.getByRole('button', { name: '保存记录', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(state.mutations).toEqual([expect.objectContaining({ category_id: 'retired-breakfast', amount: 18.5, remark: '只更正历史备注', expected_revision: 'original-version' })])
    expect(state.unexpected).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
 }
}

test('missing detail revision cannot issue PUT', async ({ page }) => {
  const state = await fixture(page, true)
  const dialog = page.getByRole('dialog', { name: '编辑交易', exact: true })
  await expect(dialog.getByRole('alert')).toContainText('未取得交易编辑版本')
  await expect(dialog.getByRole('button', { name: '保存记录', exact: true })).toBeDisabled()
  expect(state.mutations).toEqual([])
  expect(state.unexpected).toEqual([])
})
