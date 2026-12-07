import { expect, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'

test.use({ serviceWorkers: 'block' })

const hash = (letter: string) => letter.repeat(64)
const loan = {
  source_type: 'lending', source_id: 'fixture-loan', source_revision: hash('a'), decision_revision: 0,
  title: '独立应收 fixture', side: 'asset', amount: 300, deleted: false, can_include: true,
  decision: 'pending', pending_reason: 'unconfirmed',
}
const unknown = {
  ...loan, source_type: 'reminder', source_id: 'fixture-reminder', title: '历史未知提醒 fixture',
  side: 'liability', amount: null, can_include: false, source_revision: hash('b'),
  pending_reason: 'unknown_balance',
}
const snapshot = () => ({
  contract_version: 1, scope: 'current_confirmed_financial', as_of: '2026-11-03T04:00:00Z',
  account_assets: 700, account_liabilities: 0, account_net_assets: 700,
  confirmed_receivable: 0, confirmed_payable: 0, confirmed_net_worth: 700,
  extended_net_worth: null, coverage: 'pending', pending_count: 2, account_component_count: 2,
  candidates: [{ ...loan }, { ...unknown }], representation_targets: [],
})

async function accountFixture(page: Page, amount: number, receivable = false) {
  await page.route(/\/api\/v1\/accounts(?:\?|$)/, route => route.fulfill({ json: { code: 0, data: {
    list: [{ id: receivable ? 'receivable' : 'bank', name: receivable ? '已登记应收账户' : '日常银行卡',
      type: receivable ? 'receivable' : 'bank_card', icon: '', color: '#007aff', current_balance: amount,
      initial_balance: amount, total_paid: 0, sort_order: 0, is_archived: false, debt_tracking_mode: 'legacy' }],
    total_assets: amount, total_liabilities: 0, net_assets: amount,
  } } }))
}

for (const width of [390, 1440]) {
 for (const theme of ['light', 'dark'] as const) {
  test(`pending inclusion is explicit and remains partial after refresh ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.addInitScript(value => localStorage.setItem('theme', value), theme)
    const errors = await financeFixture(page, 'top', { clock: false })
    await accountFixture(page, 700)
    let current: any = snapshot()
    const commands: any[] = []
    await page.route('**/api/v1/net-worth', route => route.fulfill({ json: { code: 0, data: current } }))
    await page.route('**/api/v1/net-worth/decisions', async route => {
      const payload = route.request().postDataJSON()
      commands.push(payload)
      current = {
        ...current, confirmed_receivable: 300, confirmed_net_worth: 1000, pending_count: 1,
        candidates: [{ ...loan, decision: 'include', pending_reason: '', decision_revision: 1 }, { ...unknown }],
      }
      await route.fulfill({ json: { code: 0, data: current } })
    })
    await page.goto('/#/accounts')
    const panel = page.getByRole('region', { name: '当前扩展金融净值' })
    await expect(panel).toBeVisible()
    await expect(panel).toContainText('2 项待核对')
    await expect(panel.getByTestId('extended-net-worth')).toHaveText('待核对')
    await expect(panel).toContainText('已确认范围小计')
    await page.getByRole('button', { name: '核对净值来源', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '核对净值来源' })
    await dialog.getByRole('button', { name: '核对 历史未知提醒 fixture', exact: true }).click()
    await expect(dialog.getByRole('radio', { name: '独立纳入', exact: true })).toBeDisabled()
    await expect(dialog).toContainText('余额未明确')
    await dialog.getByRole('button', { name: '核对 独立应收 fixture', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '保存确认', exact: true })).toBeDisabled()
    await dialog.getByRole('radio', { name: '独立纳入', exact: true }).check()
    await expect(dialog.getByRole('button', { name: '保存确认', exact: true })).toBeDisabled()
    await dialog.getByRole('checkbox').check()
    await page.screenshot({ path: test.info().outputPath(`explicit-confirmation-${width}.png`), fullPage: true })
    await dialog.getByRole('button', { name: '保存确认', exact: true }).click()
    await expect(dialog).not.toBeVisible()
    expect(commands).toEqual([{
      source_type: 'lending', source_id: 'fixture-loan', source_revision: hash('a'),
      expected_revision: 0, decision: 'include',
    }])
    await expect(panel).toContainText('1 项待核对')
    await expect(panel.getByTestId('extended-net-worth')).toHaveText('待核对')
    await expect(panel.getByTestId('confirmed-net-worth')).toContainText('1,000.00')
    await page.reload()
    await expect(panel).toContainText('1 项待核对')
    await expect(panel.getByTestId('extended-net-worth')).toHaveText('待核对')
    await expect(page.getByRole('heading', { name: '账户净值', exact: true })).toBeVisible()
    expect(await page.locator('main').evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: test.info().outputPath(`pending-${width}.png`), fullPage: true })
    expect(errors).toEqual([])
  })

  test(`represented relationship and stale CAS require explicit recheck ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.addInitScript(value => localStorage.setItem('theme', value), theme)
    const errors = await financeFixture(page, 'top', { clock: false })
    await accountFixture(page, 300, true)
    let current: any = {
      ...snapshot(), account_assets: 300, account_net_assets: 300, confirmed_net_worth: 300,
      candidates: [{ ...loan }], pending_count: 1,
      representation_targets: [{ source_type: 'account', source_id: 'receivable', title: '已登记应收账户', side: 'asset', amount: 300, revision: hash('c') }],
    }
    const commands: any[] = []
    await page.route('**/api/v1/net-worth', route => route.fulfill({ json: { code: 0, data: current } }))
    await page.route('**/api/v1/net-worth/decisions', async route => {
      commands.push(route.request().postDataJSON())
      if (commands.length === 1) {
        current = { ...current, candidates: [{ ...loan, source_revision: hash('d'), amount: 200 }] }
        await route.fulfill({ status: 409, json: { code: 40900, message: '来源余额或确认关系已变化，请刷新后重新核对。' } })
      } else {
        current = { ...current, coverage: 'complete', pending_count: 0, extended_net_worth: 300,
          candidates: [{ ...current.candidates[0], decision: 'represented', decision_revision: 1, pending_reason: '', represented_by_type: 'account', represented_by_id: 'receivable' }] }
        await route.fulfill({ json: { code: 0, data: current } })
      }
    })
    await page.goto('/#/accounts')
    await page.getByRole('button', { name: '核对净值来源', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '核对净值来源' })
    await dialog.getByRole('button', { name: '核对 独立应收 fixture', exact: true }).click()
    await dialog.getByRole('radio', { name: '已由其他记录表达', exact: true }).check()
    await dialog.getByLabel('由哪条记录表达').selectOption('account:receivable')
    await dialog.getByRole('checkbox').check()
    await dialog.getByRole('button', { name: '保存确认', exact: true }).click()
    await expect(dialog.getByRole('alert')).toContainText('已变化')
    await expect(dialog.getByRole('button', { name: '保存确认', exact: true })).toBeDisabled()
    await dialog.getByRole('button', { name: '重新加载并核对', exact: true }).click()
    await expect(dialog.getByRole('radio', { name: '已由其他记录表达', exact: true })).not.toBeChecked()
    await dialog.getByRole('radio', { name: '已由其他记录表达', exact: true }).check()
    await dialog.getByLabel('由哪条记录表达').selectOption('account:receivable')
    await dialog.getByRole('checkbox').check()
    await dialog.getByRole('button', { name: '保存确认', exact: true }).click()
    await expect(dialog).not.toBeVisible()
    expect(commands[0].source_revision).toBe(hash('a'))
    expect(commands[1]).toEqual({
      source_type: 'lending', source_id: 'fixture-loan', source_revision: hash('d'), expected_revision: 0,
      decision: 'represented', represented_by_type: 'account', represented_by_id: 'receivable',
      represented_by_revision: hash('c'),
    })
    await expect(page.getByTestId('extended-net-worth')).toContainText('300.00')
    await page.screenshot({ path: test.info().outputPath(`represented-${width}.png`), fullPage: true })
    expect(errors).toEqual([])
  })

  test(`uncertain network result retries the identical declaration ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.addInitScript(value => localStorage.setItem('theme', value), theme)
    const errors = await financeFixture(page, 'top', { clock: false })
    await accountFixture(page, 700)
    let current: any = snapshot()
    const commands: any[] = []
    await page.route('**/api/v1/net-worth', route => route.fulfill({ json: { code: 0, data: current } }))
    await page.route('**/api/v1/net-worth/decisions', async route => {
      commands.push(route.request().postDataJSON())
      if (commands.length === 1) return route.abort('failed')
      current = { ...current, confirmed_receivable: 300, confirmed_net_worth: 1000, pending_count: 1,
        candidates: [{ ...loan, decision: 'include', decision_revision: 1, pending_reason: '' }, { ...unknown }] }
      await route.fulfill({ json: { code: 0, data: current } })
    })
    await page.goto('/#/accounts')
    await page.getByRole('button', { name: '核对净值来源', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '核对净值来源' })
    await dialog.getByRole('button', { name: '核对 独立应收 fixture', exact: true }).click()
    await dialog.getByRole('radio', { name: '独立纳入', exact: true }).check()
    await dialog.getByRole('checkbox').check()
    await dialog.getByRole('button', { name: '保存确认', exact: true }).click()
    await expect(dialog.getByRole('radio', { name: '独立纳入', exact: true })).toBeDisabled()
    await dialog.getByRole('button', { name: '重试同一确认', exact: true }).click()
    await expect(dialog).not.toBeVisible()
    expect(commands.length).toBe(2)
    expect(commands[0]).toEqual(commands[1])
    await expect(page.getByTestId('extended-net-worth')).toHaveText('待核对')
    expect(errors).toEqual([])
  })

  test(`missing capability never becomes a zero or account-only extended total ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.addInitScript(value => localStorage.setItem('theme', value), theme)
    const errors = await financeFixture(page, 'top', { clock: false })
    await page.route('**/api/v1/net-worth', route => route.fulfill({ status: 404, json: { code: 40401, message: 'unavailable' } }))
    await page.goto('/#/accounts')
    const panel = page.getByRole('region', { name: '当前扩展金融净值' })
    await expect(panel).toContainText('扩展净值暂不可用')
    await expect(panel.getByRole('button', { name: '重新加载扩展净值', exact: true })).toBeVisible()
    await expect(panel.getByTestId('extended-net-worth')).toHaveCount(0)
    expect(errors).toEqual([])
  })
}
}
