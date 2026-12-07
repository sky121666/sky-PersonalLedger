import { expect, test } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

const contexts = [
  { name: 'phone', width: 390, height: 844, mode: 'top' },
  { name: 'ipad-portrait', width: 768, height: 1024, mode: 'top' },
  { name: 'ipad-rail', width: 834, height: 1194, mode: 'rail' },
  { name: 'ipad-landscape', width: 1024, height: 768, mode: 'top' },
  { name: 'desktop', width: 1440, height: 1000, mode: 'rail' },
] as const

test.describe('responsive account workspace with touch and keyboard', () => {
  test.use({ hasTouch: true })
  for (const size of contexts) {
    test(`${size.name} keeps account scope actions and readable ledger`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height })
      const errors = await financeFixture(page, size.mode, { clock: false })
      await page.addInitScript(() => localStorage.setItem('theme', 'system'))
      await page.emulateMedia({ colorScheme: 'light' })
      const base = { type: 'bank_card', icon: 'landmark', color: '#007aff', initial_balance: 0, is_archived: false }
      const accounts = [
        { ...base, id: 'bank', name: '日常银行卡', current_balance: 14600.5 },
        { ...base, id: 'credit', name: '家庭信用卡', icon: 'credit-card', type: 'credit', current_balance: 4280 },
        { ...base, id: 'cash', name: '现金', type: 'cash', icon: 'banknote', current_balance: 1200 },
        { ...base, id: 'savings', name: '旅行储蓄', current_balance: 8000 },
      ]
      await page.route(/\/api\/v1\/accounts(?:\?|$)/, r => r.fulfill({ json: { code: 0, data: { list: accounts, total_assets: 23800.5, total_liabilities: 4280 } } }))
      await page.route('**/api/v1/account-logs/account/**', r => r.fulfill({ json: { code: 0, data: { list: [
        { id: 'one', type: 'expense', balance_before: 4200, balance_after: 4280, created_at: '2026-10-30T12:20:00+08:00', remark: '合成记录：家庭日常采购' },
        { id: 'two', type: 'transfer_in', balance_before: 4500, balance_after: 4200, created_at: '2026-10-29T10:35:00+08:00', remark: '合成记录：还款' },
        { id: 'three', type: 'expense', balance_before: 4340, balance_after: 4500, created_at: '2026-10-28T19:22:00+08:00', remark: '合成记录：日用品' },
      ], total: 3 } } }))
      await page.goto('/#/accounts?account_id=credit')
      const choices = page.locator('.wallet-desktop-choices')
      const card = page.locator('.wallet-side .account-card')
      const ledger = page.getByRole('region', { name: '账户余额流水' })
      await expect(card).toContainText('家庭信用卡')
      await expect(ledger.locator('.ledger-row')).toHaveCount(3)
      const contentWidth = (await page.locator('.wallet-content').boundingBox())!.width
      const cb = (await card.boundingBox())!, lb = (await ledger.boundingBox())!
      if (contentWidth < 600) {
        await expect(choices).not.toBeVisible()
        expect(lb.y).toBeGreaterThan(cb.y + cb.height)
        expect((await ledger.locator('summary').first().boundingBox())!.y).toBeLessThan(760)
      } else if (contentWidth < 740) {
        await expect(choices).toBeVisible()
        const listBox = (await choices.boundingBox())!
        expect(listBox.x).toBeGreaterThan(cb.x + cb.width)
        expect(Math.abs(listBox.y - cb.y)).toBeLessThan(2)
        expect(lb.y).toBeGreaterThan(cb.y + cb.height)
      } else {
        await expect(choices).toBeVisible()
        expect(lb.x).toBeGreaterThan(cb.x + cb.width)
      }
      expect(await page.locator('main').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
      await page.screenshot({ path: test.info().outputPath(`${size.name}-light.png`), fullPage: true })
      // A real touch activation keeps the selected account and financial actions together.
      await card.getByRole('button', { name: /^切换账户，当前/ }).tap()
      const picker = page.getByRole('dialog', { name: '切换账户', exact: true })
      await picker.getByRole('button', { name: '选择账户 日常银行卡', exact: true }).tap()
      await expect(card).toContainText('日常银行卡')
      await expect(card.getByRole('link', { name: /^管理负债 / })).toHaveCount(0)
      await card.getByRole('button', { name: /^切换账户，当前/ }).tap()
      await picker.getByRole('button', { name: '选择账户 家庭信用卡', exact: true }).tap()
      await expect(card.getByRole('link', { name: '管理负债 家庭信用卡' })).toHaveAttribute('href', '#/reminders?account_id=credit')
      await ledger.locator('summary').first().tap()
      await expect(ledger.getByText('合成记录：家庭日常采购')).toBeVisible()
      await card.getByRole('button', { name: '账户操作 家庭信用卡', exact: true }).tap()
      await page.getByRole('menuitem', { name: '编辑', exact: true }).tap()
      await page.getByPlaceholder('例如：招商银行').fill('未保存的外观走查草稿')
      await page.emulateMedia({ colorScheme: 'dark' })
      await expect(page.locator('html')).toHaveClass(/dark/)
      await expect(page.getByPlaceholder('例如：招商银行')).toHaveValue('未保存的外观走查草稿')
      await page.keyboard.press('Escape')
      await expect(card.getByRole('button', { name: '账户操作 家庭信用卡', exact: true })).toBeFocused()
      await expect(page.locator('.finance-popover')).toHaveCount(0)
      await expect(ledger.locator('.ledger-row').first()).toHaveAttribute('open', '')
      await expect(card.locator('.account-card-face')).toHaveCSS('transform', 'none')
      const allLogs = page.getByRole('link', { name: '所有账户流水', exact: true })
      await allLogs.scrollIntoViewIfNeeded()
      const nav = page.locator('.workspace-mobile-nav')
      if (await nav.isVisible()) {
        const actionBox = (await allLogs.boundingBox())!, navBox = (await nav.boundingBox())!
        expect(actionBox.y + actionBox.height).toBeLessThanOrEqual(navBox.y)
      }
      await page.locator('main').evaluate(el => el.scrollTo(0, 0))
      await page.getByRole('heading', { name: '账户', exact: true }).click()
      await page.screenshot({ path: test.info().outputPath(`${size.name}-dark.png`), fullPage: true })
      if (size.mode === 'rail') {
        await page.getByRole('button', { name: '展开侧边栏', exact: true }).tap()
        await expect(page.locator('.workspace-rail')).toHaveClass(/is-expanded/)
        // Check the final container layout, not an intermediate width during the rail transition.
        await expect(page.locator('.workspace-rail')).toHaveCSS('width', '216px')
        await expect.poll(() => page.locator('.workspace-rail').evaluate(el => el.getAnimations().filter(a => a.playState === 'running').length)).toBe(0)
        await expect(card).toContainText('家庭信用卡')
        await expect(ledger.locator('.ledger-row').first()).toHaveAttribute('open', '')
        const expandedWidth = (await page.locator('.wallet-content').boundingBox())!.width
        if (expandedWidth < 600) await expect(choices).not.toBeVisible()
        else await expect(choices).toBeVisible()
        expect(await page.locator('main').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
        await page.screenshot({ path: test.info().outputPath(`${size.name}-expanded-rail.png`), fullPage: true })
      }
      expect(errors).toEqual([])
    })
  }
})

for (const width of [768, 1440]) {
  test(`scrolling account choices keeps first and last keyboard focus fully visible ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = await financeFixture(page, 'top', { clock: false })
    const accounts = Array.from({ length: 40 }, (_, i) => ({ id: `a-${i}`, name: `模拟账户 ${i}`, type: 'bank_card', icon: 'landmark', current_balance: 100, initial_balance: 0, is_archived: false }))
    await page.route(/\/api\/v1\/accounts(?:\?|$)/, r => r.fulfill({ json: { code: 0, data: { list: accounts, total_assets: 4000, total_liabilities: 0 } } }))
    await page.goto('/#/accounts')
    const scroll = page.locator('.wallet-choice-scroll')
    for (const i of [0, 39]) {
      const choice = scroll.getByRole('button', { name: `选择账户 模拟账户 ${i}`, exact: true })
      await choice.focus()
      await expect(choice).toBeFocused()
      const ring = await choice.evaluate(el => parseFloat(getComputedStyle(el).outlineWidth) + parseFloat(getComputedStyle(el).outlineOffset))
      expect(ring).toBeGreaterThan(0)
      const box = (await choice.boundingBox())!, clip = (await scroll.boundingBox())!
      expect(box.x - ring).toBeGreaterThanOrEqual(clip.x - 1)
      expect(box.x + box.width + ring).toBeLessThanOrEqual(clip.x + clip.width + 1)
      expect(box.y - ring).toBeGreaterThanOrEqual(clip.y - 1)
      expect(box.y + box.height + ring).toBeLessThanOrEqual(clip.y + clip.height + 1)
    }
    expect(await scroll.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    expect(errors).toEqual([])
  })
}
