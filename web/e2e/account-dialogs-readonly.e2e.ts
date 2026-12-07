import { expect, test } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

const sizes = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'ipad', width: 834, height: 1194 },
  { name: 'desktop', width: 1440, height: 900 },
] as const

async function settledDialog(page: import('@playwright/test').Page, name: string) {
  const dialog = page.getByRole('dialog', { name, exact: true })
  await expect(dialog).toBeVisible()
  await expect(page.locator('.finance-dialog-enter-active')).toHaveCount(0)
  await expect(page.locator('.finance-popover')).toHaveCount(0)
  await expect.poll(() => dialog.evaluate(el => el.getAnimations().filter(a => a.playState === 'running').length)).toBe(0)
  return dialog
}

for (const size of sizes) {
  for (const theme of ['light', 'dark'] as const) {
    test(`account editor remains usable ${size.name} ${theme}`, async ({ page }) => {
      await page.setViewportSize(size)
      const errors = await financeFixture(page, 'top', { clock: false })
      await page.addInitScript(() => localStorage.setItem('theme', 'system'))
      await page.emulateMedia({ colorScheme: theme })
      const writes: { method: string; body: Record<string, unknown> }[] = []
      await page.route(/\/api\/v1\/accounts(?:\/bank)?(?:\?|$)/, async route => {
        if (route.request().method() === 'GET') return route.fallback()
        writes.push({ method: route.request().method(), body: route.request().postDataJSON() })
        await route.fulfill({ status: 503, json: { code: 1, message: '模拟保存失败，请重试' } })
      })
      await page.goto('/#/accounts?account_id=bank')
      const add = page.getByRole('button', { name: '添加新账户', exact: true })
      await add.click()
      let dialog = await settledDialog(page, '添加新卡')
      await page.screenshot({ path: test.info().outputPath(`${size.name}-${theme}-create.png`) })
      const input = dialog.getByPlaceholder('例如：招商银行', { exact: true })
      const footer = dialog.locator('.finance-dialog-footer')
      const inputBox = (await input.boundingBox())!, footerBox = (await footer.boundingBox())!
      expect(inputBox.y + inputBox.height).toBeLessThan(footerBox.y)
      await expect(dialog.getByRole('button', { name: '保存卡片', exact: true })).toBeDisabled()
      await input.fill('外观走查草稿')
      await dialog.getByRole('combobox', { name: '账户类型', exact: true }).selectOption('credit')
      await dialog.locator('input[name=initial_balance]').fill('1234.56')
      await dialog.getByRole('button', { name: '选择颜色 #6366F1', exact: true }).click()
      for (const swatch of await dialog.getByRole('button', { name: /^选择颜色 / }).all()) {
        const box = (await swatch.boundingBox())!
        expect(box.width).toBeGreaterThanOrEqual(44)
        expect(box.height).toBeGreaterThanOrEqual(44)
      }
      await expect(dialog.locator('.account-card')).toContainText('外观走查草稿')
      await expect(dialog.locator('.account-card')).toContainText('1234.56')
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      await dialog.getByRole('button', { name: '保存卡片', exact: true }).click()
      await expect(dialog.getByRole('alert')).toContainText('上次账户创建结果待确认，请使用原内容重试')
      await expect(input).toHaveValue('外观走查草稿')
      await expect(input).toBeDisabled()
      expect(writes[0]?.body).toMatchObject({ name: '外观走查草稿', type: 'credit', color: '#6366F1', initial_balance: 1234.56 })
      await dialog.getByRole('button', { name: '使用原请求确认结果', exact: true }).click()
      await expect.poll(() => writes.length).toBe(2)
      expect(writes[1]).toEqual(writes[0])
      await dialog.getByRole('button', { name: '取消', exact: true }).click()
      await expect(add).toBeFocused()
      for (const notification of await page.getByRole('button', { name: '关闭提示：模拟保存失败，请重试', exact: true }).all()) await notification.click()
      await expect(page.getByText('模拟保存失败，请重试', { exact: true })).toHaveCount(0)

      const more = page.getByRole('button', { name: '账户操作 日常银行卡', exact: true })
      await more.click()
      await page.getByRole('menuitem', { name: '编辑', exact: true }).click()
      dialog = await settledDialog(page, '编辑卡片')
      await expect(dialog.locator('input[name=initial_balance]')).toHaveCount(0)
      await expect(dialog.getByRole('combobox', { name: '账户类型', exact: true })).toHaveCount(0)
      await expect(dialog.getByPlaceholder('例如：招商银行')).toHaveValue('日常银行卡')
      await expect(dialog.getByRole('button', { name: '选择颜色 #007aff', exact: true })).toHaveAttribute('aria-pressed', 'true')
      await dialog.getByRole('button', { name: '选择颜色 #6366F1', exact: true }).click()
      await dialog.getByRole('button', { name: '选择颜色 #007aff', exact: true }).click()
      await expect(dialog.getByRole('button', { name: '选择颜色 #007aff', exact: true })).toHaveAttribute('aria-pressed', 'true')
      await dialog.locator('.finance-dialog-body').evaluate(el => el.scrollTo(0, 0))
      await page.screenshot({ path: test.info().outputPath(`${size.name}-${theme}-edit.png`) })
      await dialog.getByPlaceholder('例如：招商银行').fill('保留编辑草稿')
      await page.emulateMedia({ colorScheme: theme === 'light' ? 'dark' : 'light' })
      await expect(dialog.getByPlaceholder('例如：招商银行')).toHaveValue('保留编辑草稿')
      await dialog.getByRole('button', { name: '保存卡片', exact: true }).click()
      await expect.poll(() => writes.length).toBe(3)
      expect(Object.keys(writes[2]!.body).sort()).toEqual(['color', 'icon', 'name'])
      await expect(dialog.getByRole('button', { name: '保存卡片', exact: true })).toBeEnabled()
      await page.keyboard.press('Escape')
      await expect(more).toBeFocused()
      await expect(page.locator('.wallet-side')).toContainText('日常银行卡')
      expect(errors).toEqual([])
    })
  }

  test(`account switcher keeps search reachable and selection visible ${size.name}`, async ({ page }) => {
    await page.setViewportSize(size)
    const errors = await financeFixture(page, 'top', { clock: false })
    await page.addInitScript(() => localStorage.setItem('theme', 'dark'))
    const accounts = Array.from({ length: 30 }, (_, i) => ({ id: `a${i}`, name: i === 29 ? '家庭旅行储蓄账户（模拟长名称）' : `日常账户 ${i}`, type: i === 29 ? 'credit' : 'bank_card', icon: 'credit-card', color: '#007aff', current_balance: i === 29 ? -1234 : 50, initial_balance: 0, is_archived: false }))
    await page.route(/\/api\/v1\/accounts(?:\?|$)/, r => r.fulfill({ json: { code: 0, data: { list: accounts, total_assets: 1450, total_liabilities: 0 } } }))
    await page.goto('/#/accounts?account_id=a29')
    const trigger = page.getByRole('button', { name: /^切换账户，当前/ })
    await trigger.click()
    const dialog = await settledDialog(page, '切换账户')
    const current = dialog.getByRole('button', { name: '选择账户 家庭旅行储蓄账户（模拟长名称）', exact: true })
    await expect(current).toBeFocused()
    await expect(current).toContainText('溢缴款')
    const selectedBox = (await current.boundingBox())!, listBox = (await dialog.locator('.account-choice-list').boundingBox())!
    expect(selectedBox.y).toBeGreaterThanOrEqual(listBox.y)
    expect(selectedBox.y + selectedBox.height).toBeLessThanOrEqual(listBox.y + listBox.height)
    await page.screenshot({ path: test.info().outputPath(`${size.name}-picker.png`) })
    const search = dialog.getByRole('searchbox', { name: '搜索账户' })
    const searchBox = (await search.boundingBox())!, dialogBox = (await dialog.boundingBox())!
    expect(searchBox.y).toBeGreaterThanOrEqual(dialogBox.y)
    await search.fill('不存在的账户')
    await expect(dialog.getByText('没有匹配的账户', { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: '清除搜索', exact: true }).click()
    await expect(search).toHaveValue('')
    await expect(search).toBeFocused()
    await search.fill('日常账户 0')
    await dialog.getByRole('button', { name: '选择账户 日常账户 0', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page).toHaveURL(/account_id=a0/)
    await expect(trigger).toBeFocused()
    await trigger.click()
    await settledDialog(page, '切换账户')
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    expect(errors).toEqual([])
  })
}

test.describe('compact touch dialogs', () => {
  test.use({ hasTouch: true })
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 1024, height: 768 }]) {
    test(`debt mode fields, focus trap and short viewport ${viewport.width}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      const errors = await financeFixture(page, 'top', { clock: false })
      await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
      await page.addInitScript(() => localStorage.setItem('theme', 'system'))
      await page.route('**/api/v1/debt/capabilities', r => r.fulfill({ json: { code: 0, data: { contract_version: 1, multiple_plans: true, explicit_allocation: true, reversal: true, managed_accounts: 'new_accounts_only' } } }))
      await page.goto('/#/accounts')
      const add = page.getByRole('button', { name: '添加新账户', exact: true })
      await add.tap()
      const dialog = await settledDialog(page, '添加新卡')
      await dialog.getByPlaceholder('例如：招商银行').fill('触摸走查草稿')
      await dialog.getByRole('combobox', { name: '账户类型', exact: true }).selectOption('credit')
      await dialog.getByRole('combobox', { name: '负债管理方式', exact: true }).selectOption('managed')
      await expect(dialog.getByText('仅新账户可选择；已有账户与历史还款不自动转换或重算。')).toBeVisible()
      await dialog.getByRole('button', { name: '选择颜色 #6366F1', exact: true }).tap()
      const save = dialog.getByRole('button', { name: '保存卡片', exact: true })
      await save.focus()
      await page.keyboard.press('Tab')
      await expect(dialog.getByRole('button', { name: '关闭添加新卡', exact: true })).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(save).toBeFocused()
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      await page.screenshot({ path: test.info().outputPath(`compact-${viewport.width}.png`) })
      // Simulates reduced usable height; it does not claim to emulate an actual iOS keyboard.
      await page.setViewportSize({ width: viewport.width, height: 400 })
      const name = dialog.getByPlaceholder('例如：招商银行')
      await name.click()
      await expect(name).toHaveValue('触摸走查草稿')
      const input = (await name.boundingBox())!, head = (await dialog.locator('.finance-dialog-head').boundingBox())!, foot = (await dialog.locator('.finance-dialog-footer').boundingBox())!
      expect(input.y).toBeGreaterThanOrEqual(head.y + head.height)
      expect(input.y + input.height).toBeLessThanOrEqual(foot.y)
      expect(foot.y + foot.height).toBeLessThanOrEqual(401)
      await dialog.getByRole('button', { name: '取消', exact: true }).tap()
      await expect(add).toBeFocused()
      expect(errors).toEqual([])
    })
  }
})

for (const viewport of [{ width: 390, height: 300 }, { width: 1440, height: 900 }]) {
  test(`last of one hundred accounts is fully visible after opening ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const errors = await financeFixture(page, 'top', { clock: false })
    const accounts = Array.from({ length: 100 }, (_, i) => ({ id: `a${i}`, name: `模拟账户 ${i}`, type: 'bank_card', current_balance: 100, initial_balance: 0, is_archived: false }))
    await page.route(/\/api\/v1\/accounts(?:\?|$)/, r => r.fulfill({ json: { code: 0, data: { list: accounts, total_assets: 10000, total_liabilities: 0 } } }))
    await page.goto('/#/accounts?account_id=a99')
    await page.getByRole('button', { name: /^切换账户，当前/ }).click()
    const dialog = await settledDialog(page, '切换账户')
    const selected = dialog.getByRole('button', { name: '选择账户 模拟账户 99', exact: true })
    await expect(selected).toBeFocused()
    const box = (await selected.boundingBox())!, clip = (await dialog.locator('.finance-dialog-body').boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(clip.y)
    expect(box.y + box.height).toBeLessThanOrEqual(clip.y + clip.height)
    const search = (await dialog.getByRole('searchbox').boundingBox())!
    expect(search.y).toBeGreaterThanOrEqual(clip.y)
    expect(await dialog.locator('.finance-dialog-body').evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: test.info().outputPath(`long-picker-${viewport.width}.png`) })
    await page.keyboard.press('Escape')
    expect(errors).toEqual([])
  })
}
