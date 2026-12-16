import { expect, test } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

const demoPass = 'x'.repeat(42) + 'A'
const monthPattern = /^\d{4}-\d{2}$/

test('the signed-in owner explicitly issues and revokes one member report', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 })
  const errors = await financeFixture(page, 'rail', { clock: false })
  const operations: string[] = []
  await page.route('**/api/v1/family/members/member/report-pass', async route => {
    const request = route.request()
    expect(!!request.headers().authorization).toBe(true)
    operations.push(request.method())
    if (request.method() === 'POST') {
      expect(request.postDataJSON()).toEqual({ month: expect.stringMatching(monthPattern) })
      return route.fulfill({ json: { code: 0, data: {
        pass: demoPass, expires_at: new Date(Date.now() + 600_000).toISOString(),
      } } })
    }
    return route.fulfill({ json: { code: 0, data: { revoked: true } } })
  })
  await page.goto('/#/family')
  await page.getByRole('button', { name: /家人.*默认成员/, expanded: false }).click()
  await page.getByRole('button', { name: '分享月报 家人' }).click()
  expect(operations).toEqual([])
  await page.getByRole('button', { name: '生成查看码', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('已生成一次性查看码')
  await page.getByRole('button', { name: '作废查看码' }).click()
  await expect(page.getByRole('dialog')).toContainText('该成员的查看码已作废')
  expect(operations).toEqual(['POST', 'DELETE'])
  expect(errors).toEqual([])
})

test('viewing one monthly summary does not log the recipient in', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 })
  const errors = await financeFixture(page, 'rail', { clock: false, navigation: false })
  let read = 0
  await page.route('**/api/v1/auth/refresh', route => route.fulfill({ status: 401, json: { code: 40100, message: 'fixture' } }))
  await page.route('**/api/v1/family/shared-report', async route => {
    const request = route.request()
    expect(request.headers().authorization).toBeUndefined()
    expect(request.postDataJSON()).toEqual({ pass: demoPass })
    read++
    return route.fulfill({ json: { code: 0, data: { name: '家人', month: '2026-11',
      expense_total: 125.50, count: 2, categories: [{ name: '餐饮', amount: 125.50, count: 2 }] } } })
  })
  await page.goto('/#/login')
  await page.getByRole('button', { name: '查看成员月报' }).click()
  await page.getByLabel('一次性查看码').fill(demoPass)
  await page.getByRole('button', { name: '查看月报', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('125.50')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page).toHaveURL(/#\/login/)
  expect(read).toBe(1)
  expect(errors).toEqual([])
})

