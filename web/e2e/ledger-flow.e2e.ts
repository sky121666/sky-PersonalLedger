import { expect, test } from '@playwright/test'
import dayjs from 'dayjs'

const e2ePassword = process.env.LEDGER_WEB_E2E_PASSWORD || 'LedgerWebE2ePass123!'

test.describe.configure({ mode: 'serial' })

test.beforeAll(async ({ request }) => {
  const statusResponse = await request.get('/api/v1/auth/status')
  expect(statusResponse.ok()).toBeTruthy()
  const status = await statusResponse.json()

  if (!status.data?.initialized) {
    const initResponse = await request.post('/api/v1/auth/init', {
      data: { password: e2ePassword }
    })
    expect(initResponse.ok()).toBeTruthy()
  }
})

test('desktop completes login and transaction CRUD against the real backend', async ({ page }) => {
  const remark = `Web E2E 午餐 ${Date.now()}`
  const editedRemark = `${remark} 已修改`

  await page.goto('/#/login')
  await expect(page.getByRole('heading', { name: '欢迎回来' })).toBeVisible()

  await page.getByLabel('密码', { exact: true }).fill('wrong-password')
  await page.getByRole('button', { name: '解锁' }).click()
  await expect(page.getByText('密码错误，请重试', { exact: true })).toBeVisible()

  await page.getByLabel('密码', { exact: true }).fill(e2ePassword)
  await page.getByRole('button', { name: '解锁' }).click()
  await expect(page).toHaveURL(/\/#\/$/)
  await expect(page.getByRole('button', { name: '记一笔' })).toBeVisible()

  const quickEntryButton = page.getByRole('button', { name: '记一笔' })
  // Keyboard focus restoration must start with a focused trigger.
  await quickEntryButton.focus()
  await quickEntryButton.press('Enter')
  let createDialog = page.getByRole('dialog', { name: '新增交易' })
  await expect(createDialog).toBeVisible()
  await expect(createDialog.getByLabel('金额')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(createDialog).toHaveCount(0)
  await expect(quickEntryButton).toBeFocused()

  await quickEntryButton.click()
  createDialog = page.getByRole('dialog', { name: '新增交易' })
  await expect(createDialog).toBeVisible()
  await createDialog.getByLabel('金额').fill('18.50')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(createDialog.getByLabel('金额')).toHaveValue('18.50')
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(createDialog.getByLabel('金额')).toHaveValue('18.50')
  await createDialog.getByRole('button', { name: '选择餐饮分类' }).click()
  await expect(createDialog.getByLabel('账户')).not.toHaveValue('')
  await createDialog.getByLabel('备注').fill(remark)
  // Prior scenarios may seed rows later in the current month; place this fixture
  // at the latest slot so it reliably appears in the home's recent-transaction card.
  const latest = Math.max(Date.now() + 2 * 60_000, dayjs().endOf('month').hour(23).minute(50).valueOf())
  await createDialog.locator('input[type="datetime-local"]').fill(dayjs(latest).format('YYYY-MM-DDTHH:mm'))
  await createDialog.getByRole('button', { name: '保存记录' }).click()
  await expect(page.getByText('记账成功', { exact: true })).toBeVisible()
  await expect(page.getByText(remark, { exact: true })).toBeVisible()
  const homeTransactionRow = page.getByRole('article', { name: '最近交易', exact: true }).getByRole('button', { name: `查看交易 ${remark}`, exact: true })
  await expect(homeTransactionRow.getByText('-18.50', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: '明细' }).click()
  await expect(page).toHaveURL(/\/#\/transactions$/)
  await expect(page.getByRole('heading', { name: '账单明细' })).toBeVisible()
  await expect(page.getByText(remark, { exact: true })).toBeVisible()
  const transactionRow = page.locator('.group').filter({ hasText: remark }).first()
  await expect(transactionRow.getByText('−18.50', { exact: true })).toBeVisible()

  await page.getByText(remark, { exact: true }).click()
  const editDialog = page.getByRole('dialog', { name: '编辑交易' })
  await expect(editDialog).toBeVisible()
  await editDialog.getByLabel('金额').fill('19.75')
  await editDialog.getByLabel('备注').fill(editedRemark)
  await editDialog.getByRole('button', { name: '保存记录' }).click()
  await expect(page.getByText('修改成功', { exact: true })).toBeVisible()
  await expect(page.getByText(editedRemark, { exact: true })).toBeVisible()
  const editedTransactionRow = page.locator('.group').filter({ hasText: editedRemark }).first()
  await expect(editedTransactionRow.getByText('−19.75', { exact: true })).toBeVisible()

  await page.setViewportSize({ width: 390, height: 844 })
  const actions = page.getByRole('button', { name: `交易操作 ${editedRemark}`, exact: true })
  await expect(actions).toBeVisible()
  await actions.click()
  await page.getByRole('menuitem', { name: '删除…', exact: true }).click()
  await expect(page.getByRole('heading', { name: '确认删除' })).toBeVisible()
  await page.getByRole('button', { name: '确认删除', exact: true }).click()
  await expect(page.getByText('删除成功', { exact: true })).toBeVisible()
  await expect(page.getByText(editedRemark, { exact: true })).toHaveCount(0)
})

test.describe('mobile shell', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true
  })

  test('keeps primary navigation and quick entry reachable', async ({ page }) => {
    await page.goto('/#/login')
    await page.getByLabel('密码', { exact: true }).fill(e2ePassword)
    await page.getByRole('button', { name: '解锁' }).click()
    await expect(page).toHaveURL(/\/#\/$/)

    for (const label of ['首页', '明细', '统计', '预算', '更多导航']) {
      const navigationButton = page.getByRole('button', { name: label, exact: true })
      await expect(navigationButton).toBeVisible()
      const bounds = await navigationButton.boundingBox()
      expect(bounds?.height ?? 0).toBeGreaterThanOrEqual(44)
    }

    await page.getByRole('button', { name: '记一笔' }).click()
    const dialog = page.getByRole('dialog', { name: '新增交易' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByLabel('金额')).toBeVisible()
    await expect(dialog.getByLabel('账户')).toBeVisible()
    await dialog.getByRole('button', { name: '关闭交易表单' }).click()
    await expect(dialog).toHaveCount(0)

    await page.getByRole('button', { name: '更多导航', exact: true }).click()
    await page.getByRole('link', { name: '设置', exact: true }).click()
    await expect(page).toHaveURL(/\/#\/settings$/)
    const logoutTrigger = page.getByRole('button', { name: '退出登录' })
    await logoutTrigger.focus()
    await logoutTrigger.press('Enter')
    const logoutDialog = page.getByRole('dialog', { name: '确认退出' })
    const cancelLogout = logoutDialog.getByRole('button', { name: '取消' })
    const confirmLogout = logoutDialog.getByRole('button', { name: '退出', exact: true })
    await expect(cancelLogout).toBeFocused()
    const closeLogout = logoutDialog.getByRole('button', { name: '关闭确认退出', exact: true })
    await page.keyboard.press('Shift+Tab')
    await expect(closeLogout).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(confirmLogout).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(closeLogout).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(logoutDialog).toHaveCount(0)
    await expect(logoutTrigger).toBeFocused()
  })
})
