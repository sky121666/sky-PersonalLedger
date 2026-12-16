import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

async function auditFixture(page: Page) {
  const unexpected: string[] = []
  await page.context().route('**/*', async route => {
    const request = route.request()
    if (new URL(request.url()).pathname.startsWith('/api/') || request.method() !== 'GET') {
      unexpected.push(`${request.method()} ${new URL(request.url()).pathname}`)
      return route.abort()
    }
    return route.continue()
  })
  const errors = await financeFixture(page, 'top', { clock: false, contextRoutes: true })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  return () => {
    expect(unexpected, 'all business API calls must be declared in the fixture').toEqual([])
    expect(errors).toEqual([])
  }
}

for (const width of [320, 1440]) {
  test(`first inventory empty state keeps its copy and action readable at ${width}`, async ({ page }) => {
    const verify = await auditFixture(page)
    await page.setViewportSize({ width, height: 900 })
    await page.route('**/api/v1/inventory', route => route.fulfill({
      json: { code: 0, data: { categories: [], items: [] } },
    }))
    await page.goto('/#/inventory')
    const empty = page.locator('.inventory-empty')
    await expect(empty.getByRole('heading')).toHaveText('家里有什么，一眼就知道')
    const copy = empty.locator('p')
    const action = empty.getByRole('button', { name: '启用物品管理', exact: true })
    expect((await copy.boundingBox())!.width).toBeGreaterThan(150)
    expect((await action.boundingBox())!.width).toBeGreaterThan(100)
    expect(await action.evaluate(element => element.scrollHeight <= element.clientHeight + 1)).toBe(true)
    expect(await page.getByRole('main').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
    await page.screenshot({ path: test.info().outputPath(`inventory-empty-${width}.png`) })
    verify()
  })
}

test('home CSS does not change the transaction list after client navigation', async ({ page }) => {
  const verify = await auditFixture(page)
  await page.goto('/#/transactions')
  const row = page.locator('.transaction-row').first()
  await expect(row).toBeVisible()
  const readStyle = () => row.evaluate(element => {
    const style = getComputedStyle(element)
    return [style.borderRadius, style.borderWidth, style.padding, style.gridTemplateColumns, style.backgroundColor]
  })
  const direct = await readStyle()
  await page.getByRole('button', { name: '首页', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: /^首页 · \d{4}年\d{1,2}月$/ })).toBeVisible()
  await page.getByRole('button', { name: '明细', exact: true }).click()
  await expect(page).toHaveURL(/\/#\/transactions$/)
  await expect(page.getByRole('heading', { name: '账单明细', exact: true })).toBeVisible()
  await expect(row).toBeVisible()
  expect(await readStyle()).toEqual(direct)
  verify()
})

test('320px home preserves complete large amounts in separate metric rows', async ({ page }) => {
  const verify = await auditFixture(page)
  await page.setViewportSize({ width: 320, height: 900 })
  await page.route('**/api/v1/statistics/overview*', route => route.fulfill({
    json: { code: 0, data: { income: 123456789.12, expense: 98765432.10, balance: 24691357.02 } },
  }))
  await page.goto('/#/')
  const amounts = page.locator('.home-widget-flow .cash-metric strong')
  await expect(amounts).toHaveCount(2)
  await expect(amounts.first()).toHaveText('+123,456,789.12')
  for (const amount of await amounts.all()) {
    expect(await amount.evaluate(element => {
      const range = document.createRange()
      range.selectNodeContents(element)
      return {
        lines: range.getClientRects().length,
        fits: element.scrollWidth <= element.clientWidth + 1,
      }
    })).toEqual({ lines: 1, fits: true })
  }
  await page.screenshot({ path: test.info().outputPath('home-large-amounts-320.png') })
  verify()
})

test('320px lending card keeps both complete amounts inside its bounds', async ({ page }) => {
  const verify = await auditFixture(page)
  await page.setViewportSize({ width: 320, height: 900 })
  await page.addInitScript(() => {
    localStorage.setItem('personal-ledger:workspace:%2Fapi%2Fv1:928:home', JSON.stringify({
      version: 1, revision: 'lending-long-amounts', value: {
        widgets: [{ id: 'lending', kind: 'lending', config: {}, sizes: { desktop: 'medium', mobile: 'medium' } }],
        orders: { desktop: ['lending'], mobile: ['lending'] },
      },
    }))
  })
  await page.route('**/api/v1/lendings/summary', route => route.fulfill({
    json: { code: 0, data: {
      total_receivable: 123456789012.34, total_payable: 98765432101.23, net_lending: 24691356911.11,
      active_lend_out: 1, active_borrow_in: 1, settled_lend_out: 0, settled_borrow_in: 0,
    } },
  }))
  await page.goto('/#/')
  const panels = page.locator('.lending-panels')
  await expect(panels.locator('strong').first()).toHaveText('123,456,789,012.34')
  expect(await panels.evaluate(element => {
    const panel = element.getBoundingClientRect()
    const rows = [...element.children].map(child => child.getBoundingClientRect())
    const amounts = [...element.querySelectorAll('strong')].map(amount => {
      const range = document.createRange()
      range.selectNodeContents(amount)
      return [...range.getClientRects()]
    }).flat()
    return {
      separateRows: rows[1]!.top >= rows[0]!.bottom,
      amountsFit: amounts.every(amount => amount.left >= panel.left && amount.right <= panel.right + 1),
    }
  })).toEqual({ separateRows: true, amountsFit: true })
  await page.screenshot({ path: test.info().outputPath('home-lending-large-amounts-320.png') })
  verify()
})

test('desktop more belongs to the utilities and retains the current destination', async ({ page }) => {
  const verify = await auditFixture(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/#/inventory')
  const more = page.getByRole('button', { name: '打开更多导航', exact: true })
  await expect(page.locator('.workspace-top-nav').getByRole('button', { name: '打开更多导航' })).toHaveCount(0)
  await expect(page.locator('.workspace-utilities').getByRole('button', { name: '打开更多导航' })).toBeVisible()
  await expect(more.locator('svg')).toHaveClass(/lucide-ellipsis(?:\s|$)/)
  await expect(more).toHaveClass(/has-current-page/)
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await more.click()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
  await expect(more).toHaveClass(/has-current-page/)
  verify()
})

test('unrelated optional refresh cannot lock the home account selector', async ({ page }) => {
  const verify = await auditFixture(page)
  let finishFamily!: () => void
  const family = new Promise<void>(resolve => { finishFamily = resolve })
  await page.addInitScript(() => {
    const widgets = [
      { id: 'accounts', kind: 'accounts', config: {}, sizes: { desktop: 'medium', mobile: 'medium' } },
      { id: 'family', kind: 'family', config: {}, sizes: { desktop: 'medium', mobile: 'medium' } },
    ]
    localStorage.setItem('personal-ledger:workspace:%2Fapi%2Fv1:928:home', JSON.stringify({
      version: 1, revision: 'account-independent', value: {
        widgets, orders: { desktop: ['accounts', 'family'], mobile: ['accounts', 'family'] },
      },
    }))
  })
  await page.route('**/api/v1/family/summary*', async route => {
    await family
    await route.fulfill({ json: { code: 0, data: { members: [], total_expense: 0 } } })
  })
  try {
    await page.goto('/#/')
    await expect(page.locator('.account-tiles')).toBeVisible()
    await page.getByRole('button', { name: '首页卡片', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '首页卡片', exact: true })
    await dialog.getByRole('button', { name: '添加指定账户', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '组件关联账户', exact: true })).toBeEnabled()
    await expect(dialog.getByRole('button', { name: '调整大小与布局', exact: true })).toBeVisible()
    await expect(dialog).toContainText('同时影响桌面和手机')
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
  } finally {
    finishFamily()
  }
  verify()
})

test('mobile focus stays visible when leaving more for the content on a short screen', async ({ page }) => {
  const verify = await auditFixture(page)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/#/')
  const more = page.getByRole('button', { name: '更多导航', exact: true })
  await more.click()
  const menu = page.getByRole('region', { name: '更多功能', exact: true })
  await expect(menu).toBeVisible()
  await menu.getByRole('button').first().focus()
  await page.keyboard.press('Shift+Tab')
  const bounds = await page.evaluate(() => {
    const focused = document.activeElement as HTMLElement
    const rectangle = focused.getBoundingClientRect()
    const nav = document.querySelector('.workspace-mobile-nav')!.getBoundingClientRect()
    return { top: rectangle.top, bottom: rectangle.bottom, limit: nav.height ? nav.top : innerHeight }
  })
  expect(bounds.top).toBeGreaterThanOrEqual(0)
  expect(bounds.bottom).toBeLessThanOrEqual(bounds.limit)
  verify()
})

test('restore initialization failure exposes an enabled retry and recovers without reopening', async ({ page }) => {
  const verify = await auditFixture(page)
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: '设置', exact: true })).toBeVisible()
  let failed = true
  await page.route('**/api/v1/auth/profile', route => route.fulfill(failed
    ? { status: 503, json: { code: 50300, message: '模拟资料读取失败' } }
    : { json: { code: 0, data: { id: 928, username: 'Finance theme fixture', nickname: '', avatar: '', bio: '' } } }))
  await page.getByRole('button', { name: '恢复备份', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '恢复备份', exact: true })
  const retry = dialog.getByRole('button', { name: '重试', exact: true })
  await expect(retry).toBeEnabled()
  await expect(dialog.getByRole('button', { name: '开始恢复', exact: true })).toBeDisabled()
  failed = false
  await retry.click()
  await expect(dialog.getByRole('button', { name: '选择 JSON 备份文件', exact: true })).toBeEnabled()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  verify()
})

test('unknown setup status cannot advance to the access password and can retry reading', async ({ page }) => {
  const verify = await auditFixture(page)
  await page.setViewportSize({ width: 320, height: 900 })
  await page.route('**/api/v1/auth/status', route => route.fulfill({ json: { code: 0, data: { initialized: false } } }))
  let reads = 0
  await page.route('**/api/v1/setup/status', route => {
    reads++
    return route.fulfill({ status: 503, json: { code: 50300, message: '模拟初始化状态不可读' } })
  })
  await page.goto('/#/setup')
  await expect(page.getByRole('heading', { name: '初始化状态尚未确认', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '继续使用当前配置', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '重新读取初始化状态', exact: true }).click()
  await expect.poll(() => reads).toBe(2)
  await expect(page.getByRole('heading', { name: '初始化状态尚未确认', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: '设置访问密码', exact: true })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('setup-read-failure-320.png') })
  verify()
})

test('null backup files do not break settings and the switch exposes its name and state', async ({ page }) => {
  const verify = await auditFixture(page)
  await page.setViewportSize({ width: 320, height: 900 })
  await page.route('**/api/v1/backup/auto/settings', route => route.fulfill({
    json: { code: 0, data: { enabled: false, frequency: 'daily', hour: 3, max_backups: 10 } },
  }))
  await page.route('**/api/v1/backup/auto/list', route => route.fulfill({ json: { code: 0, data: { files: null } } }))
  await page.goto('/#/settings')
  await page.getByRole('button', { name: '自动备份', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '自动备份设置', exact: true })
  const toggle = dialog.getByRole('switch', { name: '启用自动备份', exact: true })
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(dialog.getByRole('button', { name: '保存设置', exact: true })).toBeEnabled()
  await toggle.focus()
  await page.keyboard.press('Space')
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  const confirmation = page.getByRole('dialog', { name: '放弃未保存的修改', exact: true })
  await expect(confirmation).toBeVisible()
  await confirmation.getByRole('button', { name: '继续编辑', exact: true }).click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await confirmation.getByRole('button', { name: '放弃修改', exact: true }).click()
  await page.getByRole('button', { name: '自动备份', exact: true }).click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Escape')
  verify()
})

test('profile upload is keyboard reachable and invalid email stays in the unsaved draft', async ({ page }) => {
  const verify = await auditFixture(page)
  await page.goto('/#/settings')
  await page.getByRole('button', { name: '编辑个人信息', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '编辑个人信息', exact: true })
  const upload = dialog.getByRole('button', { name: '上传头像', exact: true })
  await expect(upload).toBeEnabled()
  await upload.focus()
  const chooser = page.waitForEvent('filechooser')
  await page.keyboard.press('Enter')
  await (await chooser).setFiles([])
  const email = dialog.getByRole('textbox', { name: '邮箱', exact: true })
  await email.fill('invalid-email')
  await email.press('Enter')
  await expect(email).toBeFocused()
  expect(await email.evaluate(element => (element as HTMLInputElement).validity.typeMismatch)).toBe(true)
  await page.keyboard.press('Escape')
  const confirmation = page.getByRole('dialog', { name: '放弃未保存的修改', exact: true })
  await expect(confirmation).toBeVisible()
  await confirmation.getByRole('button', { name: '继续编辑', exact: true }).click()
  await expect(email).toHaveValue('invalid-email')
  await page.keyboard.press('Escape')
  await confirmation.getByRole('button', { name: '放弃修改', exact: true }).click()
  verify()
})

test('token read failure is distinct from an empty list and retries in place', async ({ page }) => {
  const verify = await auditFixture(page)
  let failed = true
  await page.route('**/api/v1/api-tokens', route => route.fulfill(failed
    ? { status: 503, json: { code: 50300, message: '模拟令牌读取失败' } }
    : { json: { code: 0, data: { list: [] } } }))
  await page.goto('/#/settings')
  await page.getByRole('button', { name: 'API Token', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'API Token 管理', exact: true })
  await expect(dialog.getByRole('alert')).toContainText('读取令牌列表失败')
  await expect(dialog.getByText('暂无令牌', { exact: true })).toHaveCount(0)
  failed = false
  await dialog.getByRole('button', { name: '重新读取令牌', exact: true }).click()
  await expect(dialog.getByText('暂无令牌', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  verify()
})
