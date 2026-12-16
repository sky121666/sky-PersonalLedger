import { expect, test, type Page } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

const key = 'quick-entry:' + '1'.repeat(64)
const item = {
  type: 'expense', currency: 'CNY', amount: '32.80', transaction_date: '2026-10-28', remark: '街角面馆',
  category_id: 'food', category_name: '餐饮', account_id: 'bank', confidence: .98,
  duplicate: false, warnings: [] as string[], auto_eligible: true, entry_key: key,
}

async function setup(page: Page, width: number, candidate: typeof item & {
  suggestion?: { source: 'history' | 'remembered'; account_id: string; category_id: string; count: number }
} = item) {
  await page.setViewportSize({ width, height: width === 320 ? 568 : 844 })
  const errors = await financeFixture(page, 'rail', { clock: false })
  const recognitions: Record<string, string>[] = []
  const probes: unknown[] = []
  const writes: Record<string, unknown>[] = []
  await page.route('**/api/v1/**', async route => {
    const r = route.request()
    const path = new URL(r.url()).pathname.replace('/api/v1', '')
    if (r.method() !== 'POST') return route.fallback()
    if (path === '/ai/quick-entry/probe') {
      probes.push(r.postDataJSON())
      return route.fulfill({ json: { code: 0, data: { supported: true, kind: 'image', model: 'fixture' } } })
    }
    if (path === '/ai/quick-entry/recognize') {
      recognitions.push(r.postDataJSON())
      return route.fulfill({ json: { code: 0, data: candidate } })
    }
    if (path === '/transactions') {
      writes.push(r.postDataJSON())
      return route.fulfill({ status: 201, json: { code: 0, data: { ...r.postDataJSON(), id: 'created-test', user_id: 928 } } })
    }
    return route.fallback()
  })
  await page.goto('/#/transactions')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('记一笔').click()
  await button('智能快记').click()
  const dialog = page.getByRole('dialog', { name: '智能快记' })
  await expect(dialog).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await dialog.getByRole('combobox').first().selectOption('provider')
  await dialog.getByRole('combobox').nth(1).selectOption('bank')
  for (const select of await dialog.getByRole('combobox').all()) {
    expect((await select.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  return { errors, button, probes, recognitions, writes, dialog }
}

test('phone Dock to camera, synthetic probe, bounded automatic write using the recognition key', async ({ page }, info) => {
  const { errors, button, probes, recognitions, writes, dialog } = await setup(page, 390)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4uYAAAAASUVORK5CYII=', 'base64')
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'synthetic.png', mimeType: 'image/png', buffer: png })
  await expect(page.getByAltText('待识别图片预览')).toBeVisible()
  expect(recognitions).toHaveLength(0)
  await button('测试识图能力').click()
  await expect(page.getByText(/测试通过/)).toBeVisible()
  expect(probes).toEqual([{ provider_id: 'provider', kind: 'image' }])
  await dialog.getByRole('checkbox').check()
  await expect(button('发送识别并记账')).toBeDisabled()
  await page.getByPlaceholder('例如 50.00').fill('50')
  expect(writes).toHaveLength(0)
  await page.screenshot({ path: info.outputPath('quick-image.png') })
  await button('发送识别并记账').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(recognitions).toEqual([{ provider_id: 'provider', account_id: 'bank', image_data_url: 'data:image/png;base64,' + png.toString('base64') }])
  expect(writes).toEqual([{ type: 'expense', amount: 32.8, account_id: 'bank', category_id: 'food', remark: '街角面馆', transaction_date: '2026-10-28', idempotency_key: key }])
  expect(errors).toEqual([])
})

test('small phone requires manual review on risk and retains exact decimal edits', async ({ page }, info) => {
  const { errors, button, recognitions, writes, dialog } = await setup(page, 320, { ...item, auto_eligible: false, warnings: ['请核对交易日期'] })
  await button('文字').click()
  await dialog.locator('textarea').fill('午餐 32.80 元')
  await dialog.getByRole('checkbox').check()
  await page.getByPlaceholder('例如 50.00').fill('20')
  await button('发送识别并记账').click()
  const review = page.getByRole('dialog', { name: '核对交易' })
  await expect(review).toBeVisible()
  for (const select of await review.getByRole('combobox').all()) {
    expect((await select.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
  expect(recognitions).toEqual([{ provider_id: 'provider', account_id: 'bank', text: '午餐 32.80 元' }])
  expect(writes).toHaveLength(0)
  expect(await review.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await review.getByLabel(/金额/).fill('19.29')
  await page.screenshot({ path: info.outputPath('quick-review.png') })
  await button('确认记账').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(writes).toEqual([expect.objectContaining({ idempotency_key: key, amount: 19.29 })])
  expect(errors).toEqual([])
})

test('conflicting merchant history requires review before saving a corrected preference', async ({ page }) => {
  const { errors, button, writes, dialog } = await setup(page, 320, {
    ...item, suggestion: { source: 'history', account_id: 'bank', category_id: 'travel', count: 3 },
  })
  const preferences: unknown[] = []
  await page.route('**/api/v1/ai/quick-entry/merchant', async route => {
    expect(writes).toHaveLength(1)
    preferences.push(route.request().postDataJSON())
    await route.fulfill({ json: { code: 0, data: { remembered: true } } })
  })
  await button('文字').click()
  await dialog.locator('textarea').fill('街角面馆 32.80 元')
  await dialog.getByRole('checkbox').check()
  await page.getByPlaceholder('例如 50.00').fill('50')
  await button('发送识别并记账').click()
  const review = page.getByRole('dialog', { name: '核对交易' })
  await review.getByRole('button', { name: /历史推荐.*交通.*采用/ }).click()
  await review.getByLabel('记住这家').check()
  expect(writes).toEqual([])
  expect(preferences).toEqual([])
  await button('确认记账').click()
  // The dialog changes its title to 记账状态 while the second request is pending.
  await expect(page.getByText('已记账，已记住这家', { exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(writes).toEqual([expect.objectContaining({ category_id: 'travel', idempotency_key: key })])
  expect(preferences).toEqual([{ action: 'remember', merchant: item.remark, type: 'expense', account_id: 'bank', category_id: 'travel' }])
  expect(errors).toEqual([])
})

test('already posted reference blocks both automatic and manual submissions', async ({ page }) => {
  const { button, dialog, writes, errors } = await setup(page, 390, { ...item, auto_eligible: false, duplicate: true })
  await button('文字').click()
  await dialog.locator('textarea').fill('今天街角面馆 32.80 元')
  await button('发送并识别').click()
  await expect(page.getByText(/可能已记过/)).toBeVisible()
  await expect(button('确认记账')).toBeDisabled()
  await button('返回').click()
  await button('取消').click()
  expect(writes).toHaveLength(0)
  expect(errors).toEqual([])
})

test('first use leads to model settings without sending a receipt or losing the open draft', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const errors = await financeFixture(page, 'rail', { clock: false })
  const requests: string[] = []
  await page.route('**/api/v1/ai/**', async route => {
    const r = route.request()
    if (r.method() !== 'GET') {
      requests.push(r.method())
      return route.abort()
    }
    const data = r.url().endsWith('/schedule/settings')
      ? { enabled: false, weekly_enabled: true, monthly_enabled: true, hour: 8 }
      : []
    return route.fulfill({ json: { code: 0, data } })
  })
  await page.goto('/#/transactions')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('记一笔').click()
  await page.locator('#transaction-remark').fill('保留输入的午餐备注')
  await button('智能快记').click()
  await button('去 AI 设置添加或启用模型').click()
  await expect(page).toHaveURL(/#\/ai\/settings$/)
  await expect(button('新增服务')).toBeEnabled()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goBack()
  await button('记一笔').click()
  await expect(page.locator('#transaction-remark')).toHaveValue('保留输入的午餐备注')
  expect(requests).toEqual([])
  expect(errors).toEqual([])
})
