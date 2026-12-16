import { changeWorkspaceScheme } from './fixtures/navigationDisplay'
import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'
async function choose(page: Page, name: string) {
  await page.getByRole('button', { name: /^切换账户，当前/ }).click()
  const dialog = page.getByRole('dialog', { name: '切换账户', exact: true })
  await expect(dialog.locator('[aria-pressed=true]')).toBeFocused()
  await dialog.getByRole('searchbox', { name: '搜索账户' }).fill(name)
  await dialog.getByRole('button', { name: `选择账户 ${name}`, exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^切换账户，当前/ })).toBeFocused()
}
for (const width of [390, 1440]) for (const theme of ['light', 'dark']) {
  test(`wallet B integrates switching debt overpayment and failure recovery ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 1000 })
    const errors = await financeFixture(page, 'top', { clock: false })
    await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
    const base = { icon: 'credit-card', color: '#007aff', initial_balance: 0, is_archived: false, total_paid: 0, sort_order: 0 }
    const accounts = [{ ...base, id: 'bank', name: '日常银行卡', type: 'bank_card', current_balance: 8800 },
      { ...base, id: 'credit', name: '家庭信用卡', type: 'credit', current_balance: 4280, debt_tracking_mode: 'managed' },
      { ...base, id: 'over', name: '备用信用卡', type: 'credit', current_balance: -320 }]
    await page.route(/\/api\/v1\/accounts(?:\?|$)/, route => route.fulfill({ json: { code: 0, data: { list: accounts, total_assets: 9120, total_liabilities: 4280 } } }))
    let initialError = true, moreError = true
    await page.route('**/api/v1/account-logs/account/**', route => {
      const url = new URL(route.request().url()), id = url.pathname.split('/').pop(), next = url.searchParams.get('page') === '2'
      if (id === 'bank' && (initialError || (next && moreError))) {
        initialError = false; if (next) moreError = false
        return route.fulfill({ status: 503, json: { message: '暂时不可用' } })
      }
      const log = { id: `${id}-${next ? 2 : 1}`, account_id: id, type: id === 'over' ? 'transfer_in' : 'expense', balance_before: id === 'over' ? 180 : id === 'credit' ? 4000 : 9000, balance_after: id === 'over' ? -320 : id === 'credit' ? 4280 : 8800, remark: '模拟记录，保留完整备注。', created_at: '2026-10-29T12:00:00+08:00', debt_operation_id: id === 'credit' ? 'op-1' : undefined }
      return route.fulfill({ json: { code: 0, data: { list: [log], total: id === 'bank' ? 2 : 1, page: next ? 2 : 1, page_size: 20 } } })
    })
    await page.goto('/#/accounts')
    const ledger = page.getByRole('region', { name: '账户余额流水' })
    await expect(ledger.getByText('流水暂时无法加载')).toBeVisible()
    await expect(page.locator('.wallet-side .account-card')).toContainText('8,800.00')
    await ledger.getByRole('button', { name: '重新加载流水' }).click()
    await expect(ledger.locator('.ledger-row')).toHaveCount(1)
    await ledger.locator('summary').click()
    await expect(ledger.getByText('变动前', { exact: true })).toBeVisible()
    await ledger.getByRole('button', { name: '加载更多', exact: true }).click()
    await expect(ledger.getByRole('alert')).toContainText('更多流水加载失败')
    await expect(ledger.locator('.ledger-row[open]')).toHaveCount(1)
    await ledger.getByRole('button', { name: '重新加载流水' }).click()
    await expect(ledger.locator('.ledger-row')).toHaveCount(2)
    await expect(ledger.locator('.ledger-row[open]')).toHaveCount(1)
    await choose(page, '家庭信用卡')
    await expect(page).toHaveURL(/account_id=credit/)
    await expect(page.locator('.wallet-side .account-card')).toContainText('当前欠款')
    const creditCard = page.locator('.wallet-side .account-card')
    const debtLink = creditCard.getByRole('link', { name: '管理负债 家庭信用卡', exact: true })
    await expect(debtLink).toBeVisible()
    const faceBox = (await creditCard.locator('.account-card-face').boundingBox())!
    const amountBox = (await creditCard.locator('.account-card-amount').boundingBox())!
    const linkBox = (await debtLink.boundingBox())!
    await expect(debtLink).toHaveCSS('min-height', '44px')
    // Firefox DOMRect may represent 44px as 43.999969px after a transform reset.
    expect(linkBox.height + 0.001).toBeGreaterThanOrEqual(44)
    expect(linkBox.y + linkBox.height).toBeLessThanOrEqual(faceBox.y + faceBox.height)
    expect(linkBox.x + linkBox.width).toBeLessThanOrEqual(faceBox.x + faceBox.width)
    expect(linkBox.x >= amountBox.x + amountBox.width || linkBox.y >= amountBox.y + amountBox.height).toBe(true)
    await page.screenshot({ path: test.info().outputPath(`debt-entry-${width}-${theme}.png`), fullPage: true })
    await expect(ledger.locator('summary')).toContainText('欠款增加')
    await expect(ledger.locator('summary')).not.toContainText('收入')
    await ledger.locator('summary').click()
    await expect(ledger.getByRole('link', { name: '查看分期凭证 credit-1' })).toHaveAttribute('href', '#/reminders?operation_id=op-1')
    await expect(page.getByRole('link', { name: '管理负债 家庭信用卡' })).toHaveAttribute('href', '#/reminders?account_id=credit')
    await choose(page, '备用信用卡')
    await expect(page.locator('.wallet-side .account-card')).toContainText('溢缴款')
    await expect(page.locator('.wallet-side .account-card')).toContainText('320.00')
    await expect(ledger.locator('summary')).toContainText('还款')
    await expect(ledger.locator('summary')).toContainText('¥500.00')
    await expect(ledger.locator('summary')).not.toContainText('欠款减少')
    await page.reload()
    await expect(page.locator('.wallet-side .account-card')).toContainText('备用信用卡')
    await expect(ledger.locator('.ledger-row')).toHaveCount(1)
    expect(await page.locator('main').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
    if (width < 600) {
      expect((await ledger.locator('summary').boundingBox())!.y).toBeLessThan(760)
      await expect(page.locator('.wallet-desktop-choices')).not.toBeVisible()
    } else await expect(page.locator('.wallet-desktop-choices')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath(`wallet-${width}-${theme}.png`), fullPage: true })
    expect(errors).toEqual([])
  })
}
test('late response cannot replace the newly selected account and empty is distinct from failure', async ({ page }) => {
  const errors = await financeFixture(page, 'top', { clock: false })
  let release!: () => void, started!: () => void
  const gate = new Promise<void>(r => { release = r }), request = new Promise<void>(r => { started = r })
  await page.route('**/api/v1/account-logs/account/**', async route => {
    const bank = route.request().url().includes('/bank?')
    if (bank) { started(); await gate }
    await route.fulfill({ json: { code: 0, data: { list: bank ? [{ id: 'stale', balance_before: 0, balance_after: 999, type: 'income', created_at: '2026-10-29' }] : [], total: bank ? 1 : 0 } } })
  })
  await page.goto('/#/accounts'); await request
  await choose(page, '家庭信用卡')
  await expect(page.getByText('暂无余额流水', { exact: true })).toBeVisible()
  release()
  await expect(page.locator('[data-log-id=stale]')).toHaveCount(0)
  await expect(page.getByText('暂无余额流水', { exact: true })).toBeVisible()
  expect(errors).toEqual([])
})
for (const width of [390, 1440]) {
  test(`theme changes retain expanded logs and legacy audit routes remain readable ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = await financeFixture(page, 'top', { clock: false })
    await page.addInitScript(() => localStorage.setItem('theme', 'system'))
    await page.emulateMedia({ colorScheme: 'light' })
    const account = { id: 'credit', name: '归档信用卡', type: 'credit', current_balance: -200, initial_balance: 0, is_archived: true }
    await page.route(/\/api\/v1\/accounts(?:\?|$)/, route => route.fulfill({ json: { code: 0, data: { list: [account], total_assets: 200, total_liabilities: 0 } } }))
    await page.route('**/api/v1/accounts/credit', route => route.fulfill({ json: { code: 0, data: account } }))
    const log = { id: 'used', type: 'expense', account_id: 'credit', balance_before: -320, balance_after: -200, created_at: '2026-10-29T12:00:00+08:00', remark: '使用溢缴款120元' }
    await page.route('**/api/v1/account-logs**', route => route.fulfill({ json: { code: 0, data: { list: [log], total: 1, page: 1, page_size: 20 } } }))
    await page.goto('/#/accounts?account_id=credit')
    await expect(page.locator('.wallet-account-links')).toContainText('已归档')
    const row = page.locator('.ledger-row')
    await expect(row.locator('summary')).toContainText('溢缴款减少')
    await expect(row.locator('summary')).toContainText('−¥120.00')
    await row.locator('summary').click()
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect(row).toHaveAttribute('open', '')
    await expect(page.getByText('使用溢缴款120元', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '账户操作 归档信用卡', exact: true }).click()
    await page.getByRole('menuitem', { name: '编辑', exact: true }).click()
    await expect(page.getByRole('dialog').locator('.account-card')).toContainText('溢缴款')
    await page.getByPlaceholder('例如：招商银行').fill('未保存的草稿')
    // Follow OS theme while a dialog is open; no navigation or submitted form is needed.
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(page.locator('html')).not.toHaveClass(/dark/)
    await expect(page.getByPlaceholder('例如：招商银行')).toHaveValue('未保存的草稿')
    await page.keyboard.press('Escape')
    await changeWorkspaceScheme(page, 'dark')
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect(row).toHaveAttribute('open', '')
    await page.goto('/#/account-logs/credit')
    await expect(page.getByRole('heading', { name: '归档信用卡 流水' })).toBeVisible()
    await expect(page.locator('.ledger-row summary')).toContainText('溢缴款减少')
    await page.getByRole('button', { name: '返回账户', exact: true }).click()
    await expect(page).toHaveURL(/accounts\?account_id=credit$/)
    await page.getByRole('link', { name: '所有账户流水', exact: true }).click()
    await expect(page.getByRole('heading', { name: '账户流水', exact: true })).toBeVisible()
    await expect(page.locator('.ledger-row summary')).toContainText('余额变动')
    expect(errors).toEqual([])
  })
}
test('account search stays recoverable across groups and reopening reveals the selected row', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 850 })
  const errors = await financeFixture(page, 'top', { clock: false })
  const accounts = Array.from({ length: 62 }, (_, i) => ({ id: `a-${i}`, name: `账户 ${i}`, type: 'bank_card', is_archived: i >= 60, current_balance: 0, initial_balance: 0 }))
  await page.route(/\/api\/v1\/accounts(?:\?|$)/, route => route.fulfill({ json: { code: 0, data: { list: accounts, total_assets: 0, total_liabilities: 0 } } }))
  await page.goto('/#/accounts')
  await page.locator('.wallet-desktop-choices').getByRole('searchbox').fill('账户 59')
  await page.getByRole('button', { name: '显示归档账户' }).click()
  await expect(page.locator('.wallet-desktop-choices').getByRole('button', { name: '选择账户 账户 60', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '显示归档账户' }).click()
  await choose(page, '账户 59')
  await page.getByRole('button', { name: /^切换账户，当前/ }).click()
  const dialog = page.getByRole('dialog', { name: '切换账户' }), selected = dialog.locator('[aria-pressed=true]')
  await expect(selected).toBeFocused()
  await expect.poll(async () => {
    const box = (await selected.boundingBox())!, clip = (await dialog.locator('.finance-dialog-body').boundingBox())!
    return box.y >= clip.y && box.y + box.height <= clip.y + clip.height + 1
  }).toBe(true)
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])
})
test('a failed account name does not relabel scoped logs as all accounts', async ({ page }) => {
  const errors = await financeFixture(page, 'top', { clock: false })
  await page.route('**/api/v1/accounts/missing', r => r.fulfill({ status: 503, json: { message: 'offline' } }))
  await page.goto('/#/account-logs/missing')
  const ledger = page.getByRole('region', { name: '账户余额流水' })
  await expect(page.getByRole('alert')).toContainText('账户信息加载失败')
  await expect(ledger).not.toContainText('所有账户')
  await expect(ledger).toContainText('当前账户')
  expect(errors).toEqual([])
})
test('archiving the eighth account keeps a nonempty search clearable', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const errors = await financeFixture(page, 'top', { clock: false })
  const accounts = Array.from({ length: 8 }, (_, i) => ({ id: `a-${i}`, name: `账户 ${i}`, type: 'cash', is_archived: false, current_balance: 0, initial_balance: 0 }))
  await page.route(/\/api\/v1\/accounts(?:\?|$)/, route => route.fulfill({ json: { code: 0, data: { list: accounts, total_assets: 0, total_liabilities: 0 } } }))
  await page.route('**/api/v1/accounts/a-7/archive', route => {
    expect(route.request().method()).toBe('PATCH'); expect(route.request().postDataJSON()).toEqual({ is_archived: true })
    accounts[7]!.is_archived = true
    return route.fulfill({ json: { code: 0, message: 'ok' } })
  })
  await page.goto('/#/accounts')
  const choices = page.locator('.wallet-desktop-choices'), search = choices.getByRole('searchbox')
  await search.fill('账户 7')
  await choices.getByRole('button', { name: '选择账户 账户 7', exact: true }).click()
  await page.getByRole('button', { name: '账户操作 账户 7', exact: true }).click()
  await page.getByRole('menuitem', { name: '归档', exact: true }).click()
  await expect(page.locator('.wallet-card-name')).toContainText('账户 0')
  await expect(search).toBeVisible()
  await search.fill('')
  await expect(choices.getByRole('button', { name: /^选择账户 / })).toHaveCount(7)
  expect(errors).toEqual([])
})
