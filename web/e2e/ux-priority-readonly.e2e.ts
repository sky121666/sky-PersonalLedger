import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
import { openNavigationDisplay } from './fixtures/navigationDisplay'

test.use({ serviceWorkers: 'block' })
const navKey = 'personal-ledger:workspace:%2Fapi%2Fv1:928:navigation'
const originalPins = ['home', 'transactions', 'statistics', 'budgets', 'accounts', 'family', 'ai', 'more']

async function fixture(page: Page, theme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
  await page.addInitScript(({ key, theme, pinned }) => {
    localStorage.setItem('theme', theme)
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      version: 1, revision: 'ux-priority', value: { mode: 'top', pinned },
    }))
  }, { key: navKey, theme, pinned: originalPins })
  const errors = await financeFixture(page, 'top', { clock: false })
  const blocked: string[] = []
  await page.route('**/*', route => {
    const request = route.request(), url = new URL(request.url())
    const origin = new URL(process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:4173').origin
    if (url.origin !== origin || url.pathname.startsWith('/uploads/')) {
      blocked.push(`${request.method()} ${url.pathname}`)
      return route.abort()
    }
    return route.fallback()
  })
  return { errors, blocked }
}

for (const width of [390, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`credit debt and overpayment are explicit in home cards at ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    const state = await fixture(page, theme)
    const bank = { id: 'bank', name: '日常银行卡', type: 'bank_card', icon: 'wallet', color: '#007aff', current_balance: 8800, initial_balance: 8800, total_paid: 0, sort_order: 0, is_archived: false }
    const card = { ...bank, id: 'card', name: '家庭信用卡', type: 'credit', current_balance: 2460 }
    const overpaid = { ...card, id: 'overpaid', name: '溢缴信用卡', current_balance: -320 }
    await page.route(url => url.pathname === '/api/v1/accounts', route => route.fulfill({ json: { code: 0, data: {
      list: [bank, card, overpaid], total_assets: 9120, total_liabilities: 2460, net_assets: 6660,
    } } }))
    await page.addInitScript(() => {
      const ids = ['account-list', 'credit-detail']
      localStorage.setItem('personal-ledger:workspace:%2Fapi%2Fv1:928:home', JSON.stringify({
        version: 1, revision: 'credit-cards', value: {
          widgets: [
            { id: ids[0], kind: 'accounts', config: {}, sizes: { desktop: 'medium', mobile: 'medium' } },
            { id: ids[1], kind: 'account', config: { accountId: 'card' }, sizes: { desktop: 'small', mobile: 'small' } },
          ], orders: { desktop: ids, mobile: ids },
        },
      }))
    })
    await page.goto('/#/')
    const accounts = page.getByRole('article', { name: '我的账户', exact: true })
    const debt = accounts.locator('.account-tile').filter({ hasText: '家庭信用卡' })
    const surplus = accounts.locator('.account-tile').filter({ hasText: '溢缴信用卡' })
    await expect(debt).toContainText('当前欠款')
    await expect(debt.locator('strong')).toHaveText('2,460.00')
    await expect(debt.locator('strong')).toHaveClass(/amount-expense/)
    await expect(surplus).toContainText('溢缴款')
    await expect(surplus.locator('strong')).toHaveText('320.00')
    await expect(surplus.locator('strong')).toHaveClass(/amount-income/)
    const detail = page.getByRole('article', { name: '指定账户', exact: true })
    await expect(detail).toContainText('当前欠款')
    await expect(detail.locator('.widget-hero')).toHaveText('2,460.00')
    await expect(detail.locator('.widget-hero')).toHaveClass(/amount-expense/)
    await page.screenshot({ path: info.outputPath('credit-home.png'), fullPage: true })
    await page.getByRole('button', { name: '隐藏首页金额', exact: true }).click()
    await expect(debt.locator('strong')).toHaveText('****')
    await expect(detail.locator('.widget-hero')).toHaveText('****')
    expect(state.errors).toEqual([])
    expect(state.blocked).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })

  test(`sorting only changes order and preserves navigation beyond capacity at ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    const state = await fixture(page, theme)
    await page.goto('/#/inventory')
    const editor = await openNavigationDisplay(page)
    await editor.getByRole('button', { name: '下移明细', exact: true }).click()
    await page.screenshot({ path: info.outputPath('navigation-draft.png') })
    await editor.getByRole('button', { name: '保存导航', exact: true }).click()
    await expect(editor).toHaveCount(0)
    const expected = ['home', 'statistics', 'transactions', 'budgets', 'accounts', 'family', 'ai', 'more']
    expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).value.pinned, navKey)).toEqual(expected)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.reload()
    const nav = page.getByRole('navigation', { name: '主导航', exact: true })
    await expect(nav.getByRole('button', { name: '账户', exact: true })).toBeVisible()
    await expect(nav.getByRole('group', { name: '常用功能', exact: true }).getByRole('button')).toHaveText(['首页', '统计', '明细', '预算', '账户'])
    expect(state.errors).toEqual([])
    expect(state.blocked).toEqual([])
  })

  test(`closing an unsaved transaction requires an explicit decision at ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    const state = await fixture(page, theme)
    await page.goto('/#/transactions')
    const trigger = page.getByRole('button', { name: '记一笔', exact: true })
    await trigger.click()
    const editor = page.getByRole('dialog', { name: '新增交易', exact: true })
    const remark = editor.locator('#transaction-remark')
    await expect(remark).toBeEnabled()
    await remark.fill('保留这条尚未保存的输入')
    await page.keyboard.press('Escape')
    const confirm = page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true })
    await expect(confirm).toBeVisible()
    await expect(confirm.locator('..')).toHaveCSS('opacity', '1')
    await page.screenshot({ path: info.outputPath('transaction-discard.png') })
    await page.keyboard.press('Escape')
    await expect(confirm).toHaveCount(0)
    await expect(remark).toHaveValue('保留这条尚未保存的输入')
    await expect(remark).toBeFocused()
    const closeButton = editor.getByRole('button', { name: '关闭交易表单', exact: true })
    // A pointer click does not focus buttons in every engine. Restore the
    // actual focus at the moment the confirmation opens.
    await closeButton.evaluate(button => button.addEventListener('click', () => {
      document.activeElement?.setAttribute('data-test-close-origin', '')
    }, { once: true, capture: true }))
    await closeButton.click()
    await confirm.getByRole('button', { name: '继续编辑', exact: true }).click()
    await expect(remark).toHaveValue('保留这条尚未保存的输入')
    await expect(page.locator('[data-test-close-origin]')).toBeFocused()
    await closeButton.focus()
    await page.keyboard.press('Enter')
    await expect(confirm).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(confirm).toHaveCount(0)
    await expect(closeButton).toBeFocused()
    // Clicking the overlay uses the same close protection.
    await editor.locator('..').click({ position: { x: 1, y: 1 } })
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: '放弃修改', exact: true }).click()
    await expect(editor).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await trigger.click()
    await expect(remark).toHaveValue('')
    await editor.getByRole('button', { name: '关闭交易表单', exact: true }).click()
    await expect(editor).toHaveCount(0)
    await expect(confirm).toHaveCount(0)
    expect(state.errors).toEqual([])
    expect(state.blocked).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })

  test(`busy and uncertain writes retain the original request at ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const state = await fixture(page, theme)
    const writes: Record<string, unknown>[] = []
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    await page.route(url => url.pathname === '/api/v1/transactions', async route => {
      if (route.request().method() !== 'POST') return route.fallback()
      writes.push(route.request().postDataJSON())
      if (writes.length === 1) { await gate; return route.abort('failed') }
      return route.fulfill({ json: { code: 0, data: { id: 'synthetic-write', ...writes[0] } } })
    })
    try {
      await page.goto('/#/transactions')
      const trigger = page.getByRole('button', { name: '记一笔', exact: true })
      await trigger.click()
      const editor = page.getByRole('dialog', { name: '新增交易', exact: true })
      await expect(editor.locator('#transaction-amount')).toBeEnabled()
      await editor.locator('#transaction-amount').fill('18.5')
      await editor.getByRole('button', { name: '选择餐饮分类', exact: true }).click()
      await editor.locator('#transaction-remark').fill('结果不确定时必须保留')
      await editor.getByRole('button', { name: '保存记录', exact: true }).click()
      await expect.poll(() => writes.length).toBe(1)
      await expect(editor.getByRole('button', { name: '关闭交易表单', exact: true })).toBeDisabled()
      await page.keyboard.press('Escape')
      await expect(editor).toBeVisible()
      await expect(page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true })).toHaveCount(0)
      release()
      await expect(editor.getByRole('button', { name: '确认上次记账结果', exact: true })).toBeEnabled()
      const journal = () => page.evaluate(() => new Promise<Record<string, unknown>>((resolve, reject) => {
        const opening = indexedDB.open('personal-ledger-transaction-drafts', 1)
        opening.onerror = () => reject(opening.error)
        opening.onsuccess = () => {
          const db = opening.result, tx = db.transaction('records'), entries: Record<string, unknown> = {}
          tx.objectStore('records').openCursor().onsuccess = event => {
            const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result
            if (!cursor) return
            if (String(cursor.key).endsWith(':write')) entries[String(cursor.key)] = cursor.value
            cursor.continue()
          }
          tx.oncomplete = () => { db.close(); resolve(entries) }
          tx.onabort = () => { db.close(); reject(tx.error) }
        }
      }))
      const pending = await journal()
      expect(Object.keys(pending)).toHaveLength(1)
      await editor.getByRole('button', { name: '关闭交易表单', exact: true }).click()
      await expect(editor).toHaveCount(0)
      expect(await journal()).toEqual(pending)
      await trigger.click()
      await expect(editor.locator('#transaction-amount')).toHaveValue('18.5')
      await expect(editor.locator('#transaction-amount')).toBeDisabled()
      await editor.getByRole('button', { name: '确认上次记账结果', exact: true }).click()
      await expect(editor).toHaveCount(0)
      expect(writes).toHaveLength(2)
      expect(writes[1]).toEqual(writes[0])
      expect(await journal()).toEqual({})
      await expect(page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true })).toHaveCount(0)
      expect(state.errors).toEqual([])
      expect(state.blocked).toEqual([])
    } finally {
      release()
    }
  })

  test(`edit draft and attachments survive canceling discard at ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const state = await fixture(page, theme)
    const detail = {
      id: 'transaction', type: 'expense', amount: 120, account_id: 'bank', category_id: 'food',
      transaction_date: '2026-11-02T12:00:00+08:00', remark: '原备注', tags: '[]',
      images: '["928/transactions/transaction/original.pdf"]', edit_version: 'original-version',
    }
    const writes: Record<string, unknown>[] = []
    const operations: string[] = []
    let releaseSave!: () => void
    const saveResponse = new Promise<void>(resolve => { releaseSave = resolve })
    await page.route('**/api/v1/transactions/transaction', async route => {
      if (route.request().method() === 'PUT') {
        writes.push(route.request().postDataJSON())
        operations.push('save')
        await saveResponse
        return route.fulfill({ json: { code: 0, data: { ...detail, ...writes[writes.length - 1] } } })
      }
      if (route.request().method() !== 'GET') return route.fallback()
      return route.fulfill({ json: { code: 0, data: detail } })
    })
    await page.route(url => url.pathname === '/api/v1/upload', route => {
      if (route.request().method() !== 'DELETE') return route.fallback()
      operations.push(`delete:${new URL(route.request().url()).searchParams.get('path')}`)
      return route.fulfill({ json: { code: 0, data: { message: '已模拟清理' } } })
    })
    await page.goto('/#/transactions')
    const trigger = page.getByRole('button', { name: '查看交易 家庭采购', exact: true })
    await trigger.click()
    const editor = page.getByRole('dialog', { name: '编辑交易', exact: true })
    await expect(editor.locator('#transaction-remark')).toHaveValue('原备注')
    await page.keyboard.press('Escape')
    await expect(editor).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await trigger.click()
    await expect(editor.getByText('original.pdf', { exact: true })).toBeVisible()
    await editor.getByRole('button', { name: '移除附件 original.pdf', exact: true }).click()
    await editor.locator('#transaction-amount').fill('135')
    await page.keyboard.press('Escape')
    const confirm = page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true })
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: '继续编辑', exact: true }).click()
    await expect(editor.locator('#transaction-amount')).toHaveValue('135')
    await expect(editor.getByText('original.pdf', { exact: true })).toHaveCount(0)
    await expect(editor.locator('#transaction-amount')).toBeFocused()
    expect(operations).toEqual([])
    await page.keyboard.press('Escape')
    await confirm.getByRole('button', { name: '放弃修改', exact: true }).click()
    await expect(editor).toHaveCount(0)
    await trigger.click()
    await expect(editor.locator('#transaction-amount')).toHaveValue('120')
    await expect(editor.getByText('original.pdf', { exact: true })).toBeVisible()
    expect(operations).toEqual([])
    await editor.getByRole('button', { name: '移除附件 original.pdf', exact: true }).click()
    await editor.locator('#transaction-amount').fill('135')
    await page.keyboard.press('Escape')
    await confirm.getByRole('button', { name: '继续编辑', exact: true }).click()
    try {
      await editor.getByRole('button', { name: '保存记录', exact: true }).click()
      await expect.poll(() => writes.length).toBe(1)
      await expect(editor.getByRole('button', { name: '关闭交易表单', exact: true })).toBeDisabled()
      await page.keyboard.press('Escape')
      await expect(editor).toBeVisible()
      expect(operations).toEqual(['save'])
    } finally {
      releaseSave()
    }
    await expect(editor).toHaveCount(0)
    expect(writes).toEqual([expect.objectContaining({
      amount: 135, images: '[]', expected_revision: 'original-version',
    })])
    expect(operations).toEqual(['save', 'delete:928/transactions/transaction/original.pdf'])
    expect(state.errors).toEqual([])
    expect(state.blocked).toEqual([])
  })
}
