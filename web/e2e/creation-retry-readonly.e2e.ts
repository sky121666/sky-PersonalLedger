import { expect, test, type Page } from '@playwright/test'

// Reuse the configured app origin (locally LEDGER_WEB_E2E_BASE_URL points to 30550).
// No service startup, real login, API passthrough, or built-asset substitution.
test.use({ serviceWorkers: 'block' })

async function fixture(page: Page, replies: Array<'lost' | 'success' | 'delayed-rejection' | 40903 | 40913>) {
  const requests: Array<{ path: string; body: string }> = []
  const errors: string[] = []
  const committed = new Set<string>()
  let releaseRejection = () => {}
  const rejectionGate = new Promise<void>(resolve => { releaseRejection = resolve })
  const account = { id: 'cash', name: '模拟账户', type: 'cash', is_archived: false, initial_balance: 1000, current_balance: 1000 }
  const category = { id: 'food', name: '餐饮', type: 'expense', icon: 'utensils', color: '#007aff' }
  let templates = ['原模板', '另一个模板'].map((name, index) => ({
    id: `template-${index}`, user_id: 903, name, amount: 25, type: 'expense', account_id: account.id,
    category_id: category.id, remark: '', used_count: 0, last_used_at: null, created_at: '', updated_at: '',
  }))
  page.on('pageerror', error => errors.push(error.message))
  // Match the API pathname, not Vite's /src/api/*.ts module URLs.
  await page.route(url => url.pathname.startsWith('/api/'), async route => {
    const request = route.request(), path = new URL(request.url()).pathname.replace('/api/v1', '')
    let data: unknown
    if (path === '/auth/refresh') data = { access_token: 'creation-fixture-only', expires_in: 3600 }
    else if (request.method() === 'POST' && (path === '/lendings' || /^\/templates\/template-[01]\/apply$/.test(path))) {
      requests.push({ path, body: request.postData() || '' })
      const payload = request.postDataJSON()
      expect(payload.idempotency_key).toMatch(/^[0-9a-f-]{36}$/i)
      const reply = replies.shift()
      if (reply === 'lost') {
        committed.add(payload.idempotency_key)
        return route.abort('failed')
      }
      if (reply === 'delayed-rejection') {
        await rejectionGate
        return route.fulfill({ status: 400, json: { code: 40000, message: '首次请求未保存，请更正后重试' } })
      }
      if (reply === 40903 || reply === 40913) return route.fulfill({ status: 409, json: { code: reply, message: 'fixture conflict' } })
      if (reply !== 'success') { await route.abort(); throw Error(`Unexpected repeat: ${path}`) }
      committed.add(payload.idempotency_key)
      data = { id: 'created-once', ...payload }
    } else if (request.method() !== 'GET') {
      await route.abort()
      throw Error(`Blocked unmocked write: ${path}`)
    } else if (path === '/auth/status') data = { initialized: true }
    else if (path === '/auth/profile') data = { id: 903, username: 'Creation fixture', nickname: '', bio: '', avatar: '' }
    else if (path === '/accounts') data = { list: [account], total_assets: 1000, total_liabilities: 0 }
    else if (path === '/categories') data = { list: [category] }
    else if (path === '/templates') data = { list: templates }
    else if (path === '/lendings') data = []
    else if (path === '/lendings/summary') data = { total_receivable: 0, total_payable: 0, net_lending: 0, active_lend_out: 0, active_borrow_in: 0 }
    else {
      await route.abort()
      throw Error(`Missing read fixture: ${path}`)
    }
    await route.fulfill({ json: { code: 0, data } })
  })
  return { requests, errors, committed, releaseRejection, removeTemplates: () => { templates = [] } }
}

async function start(page: Page, kind: 'template' | 'lending') {
  await page.goto(kind === 'template' ? '/#/templates' : '/#/lendings')
  if (kind === 'template') await page.locator('article').filter({ hasText: '原模板' }).getByRole('button', { name: '使用模板' }).click()
  else await page.getByRole('button', { name: '记一笔借出', exact: true }).click()
  const dialog = page.getByRole('dialog')
  if (kind === 'template') {
    await dialog.getByLabel('金额', { exact: true }).fill('95')
    await dialog.getByLabel('日期时间').fill('2026-10-31T08:30')
  } else {
    await dialog.getByLabel('联系人姓名').fill('模拟借款人')
    await dialog.getByLabel('借贷本金').fill('100')
    await dialog.getByLabel('借贷发生日期').fill('2026-10-31T08:30')
  }
  return dialog
}

for (const kind of ['template', 'lending'] as const) {
  test(`${kind} resolves a late first rejection after navigating away and back`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 })
    const app = await fixture(page, ['delayed-rejection', 'success'])
    try {
      let dialog = await start(page, kind)
      await dialog.getByRole('button', { name: kind === 'template' ? '确认记账' : '确认', exact: true }).click()
      await expect.poll(() => app.requests.length).toBe(1)
      // Browser navigation can leave a busy dialog without completing its request.
      await page.evaluate(() => { location.hash = '/categories' })
      await expect(page.getByRole('heading', { name: '分类管理', exact: true })).toBeVisible()
      await page.evaluate(kind => { location.hash = kind === 'template' ? '/templates' : '/lendings' }, kind)
      await page.getByRole('button', { name: kind === 'template' ? '继续确认模板记账' : '继续确认新建借贷' }).click()
      dialog = page.getByRole('dialog')
      const amount = dialog.getByLabel(kind === 'template' ? '金额' : '借贷本金', { exact: true })
      await expect(amount).toBeDisabled()
      app.releaseRejection()
      await expect(amount).toBeEnabled()
      await amount.fill('120')
      await dialog.getByRole('button', { name: kind === 'template' ? '确认记账' : '确认', exact: true }).click()
      await expect(dialog).toHaveCount(0)
      expect(app.requests).toHaveLength(2)
      const [first, second] = app.requests.map(item => JSON.parse(item.body))
      expect(second.idempotency_key).not.toBe(first.idempotency_key)
      expect(kind === 'template' ? second.amount : second.principal).toBe(120)
      expect(app.committed.size).toBe(1)
      expect(app.errors).toEqual([])
    } finally {
      app.releaseRejection()
    }
  })
  for (const width of [390, 834, 1440]) for (const colorScheme of ['light', 'dark'] as const) {
    test(`${kind} preserves original request through reopen and reload at ${width} ${colorScheme}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme })
      const app = await fixture(page, ['lost', 'lost', 'success'])
      const dialog = await start(page, kind)
      await dialog.getByRole('button', { name: kind === 'template' ? '确认记账' : '确认', exact: true }).click()
      const retry = dialog.getByRole('button', { name: '重试确认结果', exact: true })
      await expect(retry).toBeEnabled()
      await expect(dialog.getByLabel(kind === 'template' ? '金额' : '借贷本金', { exact: true })).toBeDisabled()
      await dialog.getByRole('button', { name: /^关闭/ }).click()
      if (kind === 'template') await page.locator('article').filter({ hasText: '另一个模板' }).getByRole('button', { name: '使用模板' }).click()
      else await page.getByRole('button', { name: '记一笔借入', exact: true }).click()
      await expect(dialog).toHaveAccessibleName(kind === 'template' ? '使用「原模板」' : '记一笔借出')
      await expect(dialog.getByLabel(kind === 'template' ? '金额' : '借贷本金', { exact: true })).toHaveValue(kind === 'template' ? '95' : '100')
      await retry.click()
      await expect(retry).toBeEnabled()
      expect(app.requests).toHaveLength(2)
      expect(app.requests[1]).toEqual(app.requests[0])
      app.removeTemplates() // Recovery remains reachable even if no template cards survive.
      await page.reload()
      await page.getByRole('button', { name: kind === 'template' ? '继续确认模板记账' : '继续确认新建借贷' }).click()
      await expect(retry).toBeEnabled()
      await expect(page.locator('.finance-layer')).not.toHaveClass(/finance-dialog-enter/)
      await expect(dialog).toHaveCSS('transform', 'none')
      if (colorScheme === 'dark') await expect(page.locator('html')).toHaveClass(/dark/)
      else await expect(page.locator('html')).not.toHaveClass(/dark/)
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath(`${kind}-pending-${width}-${colorScheme}.png`) })
      await retry.click()
      await expect(dialog).toHaveCount(0)
      expect(app.requests).toHaveLength(3)
      expect(app.requests[2]).toEqual(app.requests[0])
      expect(app.committed.size).toBe(1)
      expect(app.errors).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      expect(await page.evaluate(kind => sessionStorage.getItem(`personal-ledger:${kind}-creation-write:v1:903`), kind)).toBeNull()
    })
  }

  test(`${kind} blocks the first write if storage fails`, async ({ page }) => {
    const app = await fixture(page, [])
    const dialog = await start(page, kind)
    await page.evaluate(() => {
      const original = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (key.includes('-creation-write:')) throw Error('fixture storage quota')
        return original.call(this, key, value)
      }
    })
    await dialog.getByRole('button', { name: kind === 'template' ? '确认记账' : '确认', exact: true }).click()
    await expect(dialog.getByRole(kind === 'template' ? 'alert' : 'status')).toContainText('尚未发送')
    expect(app.requests).toHaveLength(0)
    expect(app.errors).toEqual([])
  })

  for (const code of [40903, 40913] as const) {
    test(`${kind} can end confirmation for ${code} without another mutation`, async ({ page }) => {
      const app = await fixture(page, [code])
      const dialog = await start(page, kind)
      await dialog.getByRole('button', { name: kind === 'template' ? '确认记账' : '确认', exact: true }).click()
      await expect(dialog.getByRole('button', { name: '结束本次确认' })).toBeEnabled()
      await expect(dialog.getByLabel(kind === 'template' ? '金额' : '借贷本金', { exact: true })).toBeDisabled()
      await dialog.getByRole('button', { name: '结束本次确认' }).click()
      await expect(dialog).toHaveCount(0)
      expect(app.requests).toHaveLength(1)
      expect(await page.evaluate(kind => sessionStorage.getItem(`personal-ledger:${kind}-creation-write:v1:903`), kind)).toBeNull()
      expect(app.errors).toEqual([])
    })
  }
}
