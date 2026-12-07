import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

async function instrument(page: Page) {
  await page.addInitScript(() => {
    const state = window as typeof window & {
      __continuityCalls?: number
      __historyPushes?: number
    }
    state.__continuityCalls = 0
    state.__historyPushes = 0
    const startViewTransition = document.startViewTransition?.bind(document)
    if (startViewTransition) {
      Object.defineProperty(document, 'startViewTransition', {
        configurable: true,
        value: (callback: () => Promise<void>) => {
          state.__continuityCalls = (state.__continuityCalls ?? 0) + 1
          return startViewTransition(callback)
        },
      })
    }
    const pushState = history.pushState.bind(history)
    history.pushState = (...args) => {
      state.__historyPushes = (state.__historyPushes ?? 0) + 1
      return pushState(...args)
    }
  })
}

async function reset(page: Page) {
  await page.evaluate(() => {
    const state = window as typeof window & { __continuityCalls?: number; __historyPushes?: number }
    state.__continuityCalls = 0
    state.__historyPushes = 0
  })
}

async function openTransactions(page: Page) {
  await page.getByRole('button', { name: '明细', exact: true }).first().click()
  await expect(page.getByRole('heading', { name: '账单明细', exact: true, level: 1 })).toBeVisible()
}

test.describe('UI continuity', () => {
  test.beforeEach(async ({ page }) => {
    await instrument(page)
    await financeFixture(page, 'rail')
    await page.goto('/#/')
    await expect(page.getByRole('region', { name: '首页小组件' })).toBeVisible()
  })

  test('首页卡片标题连续到目标页面，且只导航一次', async ({ page }) => {
    await reset(page)
    const card = page.locator('[aria-label="本月收支"]').first()
    await card.getByRole('button', { name: '查看详情', exact: true }).click()
    await expect(page.getByRole('heading', { name: '统计分析', exact: true, level: 1 })).toBeVisible()
    await expect.poll(() => page.evaluate(() => (window as typeof window & { __continuityCalls?: number }).__continuityCalls)).toBeGreaterThan(0)
    expect(await page.evaluate(() => (window as typeof window & { __historyPushes?: number }).__historyPushes)).toBe(1)
  })

  test('明细行打开编辑弹层，关闭后源行仍可继续操作', async ({ page }) => {
    await openTransactions(page)
    const row = page.getByRole('button', { name: '查看交易 家庭采购', exact: true })
    await expect(row).toBeVisible()
    await reset(page)
    await row.click()
    const dialog = page.getByRole('dialog', { name: '编辑交易', exact: true })
    await expect(dialog).toBeVisible()
    await expect.poll(() => page.evaluate(() => (window as typeof window & { __continuityCalls?: number }).__continuityCalls)).toBeGreaterThan(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(row).toBeFocused()
  })

  test('筛选按钮连续到筛选弹层并回到触发按钮', async ({ page }) => {
    await openTransactions(page)
    const trigger = page.getByRole('button', { name: '筛选明细', exact: true })
    await reset(page)
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: '筛选明细', exact: true })
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()
  })

  test('应用筛选后摘要承接筛选面板', async ({ page }) => {
    await openTransactions(page)
    await reset(page)
    await page.getByRole('button', { name: '筛选明细', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '筛选明细', exact: true })
    await dialog.getByLabel('开始日期', { exact: true }).fill('2026-10-01')
    await dialog.getByRole('button', { name: '应用筛选', exact: true }).click()
    await expect(page.locator('.transaction-filter-summary')).toBeVisible()
    await expect(page.getByRole('heading', { name: '账单明细', exact: true, level: 1 })).toBeVisible()
  })

  test('物品行连续到物品详情弹层', async ({ page }) => {
    await page.goto('/#/inventory')
    await expect(page.getByRole('heading', { name: '物品', exact: true, level: 1 })).toBeVisible()
    const row = page.getByRole('button', { name: '查看 鲜牛奶', exact: true })
    await expect(row).toBeVisible()
    await reset(page)
    await row.click()
    const dialog = page.getByRole('dialog', { name: '鲜牛奶', exact: true })
    await expect(dialog).toBeVisible()
    await expect.poll(() => page.evaluate(() => (window as typeof window & { __continuityCalls?: number }).__continuityCalls)).toBeGreaterThan(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(row).toBeFocused()
  })

  test('账户选择在账户页内连续更新流水标题', async ({ page }) => {
    await page.goto('/#/accounts')
    await expect(page.getByRole('heading', { name: '账户', exact: true, level: 1 })).toBeVisible()
    const choice = page.getByRole('button', { name: '选择账户 家庭信用卡', exact: true })
    await expect(choice).toBeVisible()
    await reset(page)
    await choice.click()
    await expect(page.locator('.ledger-heading')).toContainText('家庭信用卡')
    await expect.poll(() => page.evaluate(() => (window as typeof window & { __continuityCalls?: number }).__continuityCalls)).toBeGreaterThan(0)
  })

  test('首页最近交易行连续到编辑弹层', async ({ page }) => {
    const row = page.getByRole('button', { name: '查看交易 家庭采购', exact: true }).first()
    await expect(row).toBeVisible()
    await reset(page)
    await row.click()
    await expect(page.getByRole('dialog', { name: '编辑交易', exact: true })).toBeVisible()
    await expect.poll(() => page.evaluate(() => (window as typeof window & { __continuityCalls?: number }).__continuityCalls)).toBeGreaterThan(0)
  })

  test('预算总览钻取只执行一次路由', async ({ page }) => {
    await page.goto('/#/budgets')
    await expect(page.getByRole('heading', { name: '预算管理', exact: true, level: 1 })).toBeVisible()
    const row = page.getByRole('link', { name: '查看总预算已用明细', exact: true })
    await expect(row).toBeVisible()
    await reset(page)
    await row.click()
    await expect(page.getByRole('heading', { name: '账单明细', exact: true, level: 1 })).toBeVisible()
    expect(await page.evaluate(() => (window as typeof window & { __historyPushes?: number }).__historyPushes)).toBe(1)
  })

  test('统计分类钻取只执行一次路由', async ({ page }) => {
    await page.getByRole('button', { name: '统计', exact: true }).first().click()
    await expect(page.getByRole('heading', { name: '统计分析', exact: true, level: 1 })).toBeVisible()
    const row = page.getByRole('link', { name: '查看餐饮支出明细', exact: true })
    await expect(row).toBeVisible()
    await reset(page)
    await row.click()
    await expect(page.getByRole('heading', { name: '账单明细', exact: true, level: 1 })).toBeVisible()
    expect(await page.evaluate(() => (window as typeof window & { __historyPushes?: number }).__historyPushes)).toBe(1)
    await expect.poll(() => page.evaluate(() => (window as typeof window & { __continuityCalls?: number }).__continuityCalls)).toBeGreaterThan(0)
  })

  test('减少动态时仍保持状态切换但不启动共享动画', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openTransactions(page)
    const row = page.getByRole('button', { name: '查看交易 家庭采购', exact: true })
    await reset(page)
    await row.click()
    await expect(page.getByRole('dialog', { name: '编辑交易', exact: true })).toBeVisible()
    expect(await page.evaluate(() => (window as typeof window & { __continuityCalls?: number }).__continuityCalls)).toBe(0)
  })
})
