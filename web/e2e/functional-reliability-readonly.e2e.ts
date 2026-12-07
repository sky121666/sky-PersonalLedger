import { expect, test } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

// Use the existing Vite origin. The fixture rejects any unhandled API write.
test.use({ serviceWorkers: 'block' })

for (const width of [390, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`account creation retries the same intent after response loss ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = await financeFixture(page, 'top', { clock: false })
    await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
    const requests: string[] = []
    await page.route('**/api/v1/accounts', async route => {
      if (route.request().method() !== 'POST') return route.fallback()
      requests.push(route.request().postData() || '')
      if (requests.length < 3) return route.abort('failed')
      const body = route.request().postDataJSON()
      await route.fulfill({ json: { code: 0, data: {
        ...body, id: 'account-created-once', current_balance: body.initial_balance,
        sort_order: 2, is_archived: false, debt_tracking_mode: 'legacy',
      } } })
    })
    await page.goto('/#/accounts?account_id=bank')
    const add = page.getByRole('button', { name: '添加新账户', exact: true })
    await add.click()
    let dialog = page.getByRole('dialog', { name: '添加新卡', exact: true })
    await dialog.getByPlaceholder('例如：招商银行', { exact: true }).fill('响应丢失重试账户')
    await dialog.locator('input[name=initial_balance]').fill('1234.56')
    await dialog.getByRole('button', { name: '保存卡片', exact: true }).click()
    let retry = dialog.getByRole('button', { name: '使用原请求确认结果', exact: true })
    await expect(retry).toBeEnabled()
    await expect(dialog.getByPlaceholder('例如：招商银行', { exact: true })).toBeDisabled()
    await retry.click()
    await expect.poll(() => requests.length).toBe(2)
    await expect(retry).toBeEnabled()
    await dialog.getByRole('button', { name: '关闭添加新卡', exact: true }).click()
    await expect(add).toBeFocused()
    await page.reload()
    await page.getByRole('button', { name: '添加新账户', exact: true }).click()
    dialog = page.getByRole('dialog', { name: '添加新卡', exact: true })
    await expect(dialog.getByPlaceholder('例如：招商银行', { exact: true })).toHaveValue('响应丢失重试账户')
    await expect(dialog.locator('input[name=initial_balance]')).toHaveValue('1234.56')
    retry = dialog.getByRole('button', { name: '使用原请求确认结果', exact: true })
    await expect(retry).toBeEnabled()
    await expect(dialog.locator('..')).toHaveCSS('opacity', '1')
    expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: info.outputPath(`account-retry-${width}-${theme}.png`) })
    await retry.click()
    await expect(dialog).toHaveCount(0)
    expect(requests).toHaveLength(3)
    expect(requests[1]).toBe(requests[0])
    expect(requests[2]).toBe(requests[0])
    const sent = JSON.parse(requests[0]!)
    expect(sent.idempotency_key).toMatch(/^[0-9a-f-]{36}$/i)
    expect(sent).toMatchObject({ name: '响应丢失重试账户', initial_balance: 1234.56 })
    expect(errors).toEqual([])
  })

  test(`family edit preserves metadata and recovers from failure ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = await financeFixture(page, 'top', { clock: false })
    await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
    const member = {
      id: 'member', name: '家人', relationship: '家庭成员', color: '#007aff',
      avatar: '/uploads/synthetic-avatar.png', sort_order: 0, is_enabled: true, is_default: true,
    }
    const writes: Record<string, unknown>[] = []
    await page.route('**/api/v1/family/members', route => {
      if (route.request().method() !== 'GET') return route.fallback()
      return route.fulfill({ json: { code: 0, data: [member] } })
    })
    await page.route('**/api/v1/family/members/member', async route => {
      if (route.request().method() !== 'PUT') return route.fallback()
      const body = route.request().postDataJSON()
      writes.push(body)
      if (writes.length === 1) {
        return route.fulfill({ status: 503, json: { code: 50300, message: '模拟成员保存失败，请重试' } })
      }
      Object.assign(member, body)
      await route.fulfill({ json: { code: 0, data: member } })
    })
    await page.goto('/#/family')
    const manager = page.getByRole('button', { name: '管理成员', exact: true })
    await manager.click()
    await page.getByRole('button', { name: '编辑成员 家人', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '编辑成员', exact: true })
    await dialog.getByRole('textbox', { name: '成员名称', exact: true }).fill('家人（资料更正）')
    const enabled = dialog.getByRole('switch', { name: /启用此成员/ })
    const defaultMember = dialog.getByRole('switch', { name: /设为默认成员/ })
    await enabled.uncheck()
    await expect(defaultMember).not.toBeChecked()
    await expect(defaultMember).toBeDisabled()
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(page.getByText('模拟成员保存失败，请重试', { exact: true })).toBeVisible()
    await expect(dialog.getByRole('textbox', { name: '成员名称', exact: true })).toHaveValue('家人（资料更正）')
    await expect(enabled).not.toBeChecked()
    await expect(dialog.locator('..')).toHaveCSS('opacity', '1')
    expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: info.outputPath(`family-retry-${width}-${theme}.png`) })
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(manager).toBeFocused()
    expect(writes).toHaveLength(2)
    expect(writes[1]).toEqual(writes[0])
    expect(writes[1]).toMatchObject({ is_enabled: false, is_default: false })
    expect(member.avatar).toBe('/uploads/synthetic-avatar.png')
    expect(errors).toEqual([])
  })

  test(`transaction delete requires review after conflict and read failure ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = await financeFixture(page, 'top', { clock: false })
    await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
    const deletes: string[] = []
    let detailReads = 0
    let deleted = false
    const detail = {
      id: 'transaction', type: 'expense', amount: 120, account_id: 'bank',
      account: { id: 'bank', name: '日常银行卡', type: 'bank_card', current_balance: 8800 },
      category_id: 'food', category: { id: 'food', name: '餐饮', icon: 'utensils' },
      transaction_date: '2026-10-28T12:00:00+08:00', remark: '家庭采购',
      source: 'manual', images: '[]', tags: '[]', edit_version: 'confirmed-old',
    }
    await page.route(url => url.pathname === '/api/v1/transactions', route => {
      if (!deleted) return route.fallback()
      return route.fulfill({ json: { code: 0, data: { list: [], total: 0, page: 1, page_size: 20 } } })
    })
    await page.route('**/api/v1/transactions/transaction*', async route => {
      const request = route.request()
      if (request.method() === 'GET') {
        detailReads++
        if (detailReads === 3) {
          return route.fulfill({ status: 503, json: { code: 50300, message: '模拟读取失败，请重试' } })
        }
        return route.fulfill({ json: { code: 0, data: detail } })
      }
      if (request.method() !== 'DELETE') return route.fallback()
      deletes.push(request.postDataJSON()?.expected_revision || '')
      if (deletes.length === 1) {
        detail.amount = 180
        detail.edit_version = 'confirmed-new'
        return route.fulfill({ status: 409, json: { code: 40914, message: '交易已被另一处更正，本次未删除' } })
      }
      deleted = true
      await route.fulfill({ json: { code: 0, data: null } })
    })
    await page.goto('/#/transactions')
    const trigger = page.getByRole('button', { name: '交易操作 家庭采购', exact: true })
    await trigger.click()
    await page.getByRole('menuitem', { name: '删除…', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '确认删除', exact: true })
    const confirm = dialog.getByRole('button', { name: '确认删除', exact: true })
    await expect(confirm).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()
    expect(deletes).toEqual([])
    await trigger.click()
    await page.getByRole('menuitem', { name: '删除…', exact: true }).click()
    await expect(confirm).toBeEnabled()
    await expect(dialog).toContainText('120.00')
    await confirm.click()
    await expect(confirm).toBeDisabled()
    await expect(dialog.getByRole('alert')).toContainText('交易已被另一处更正')
    expect(deletes).toEqual(['confirmed-old'])
    const refresh = dialog.getByRole('button', { name: '刷新交易并重新核对', exact: true })
    await refresh.click()
    await expect(dialog.getByRole('alert')).toContainText('模拟读取失败')
    await expect(confirm).toBeDisabled()
    expect(deletes).toHaveLength(1)
    await refresh.click()
    await expect(confirm).toBeEnabled()
    await expect(dialog).toContainText('180.00')
    await expect(dialog.locator('..')).toHaveCSS('opacity', '1')
    expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: info.outputPath(`delete-review-${width}-${theme}.png`) })
    await confirm.click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('heading', { name: '暂无交易记录', exact: true })).toBeVisible()
    await expect(page.getByRole('region', { name: '明细结果', exact: true })).toBeFocused()
    expect(deletes).toEqual(['confirmed-old', 'confirmed-new'])
    expect(errors).toEqual([])
  })

  test(`AI interruption recovery waits for explicit retry ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = await financeFixture(page, 'top', { clock: false })
    await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
    let running = true
    let completed = false
    const generated: Record<string, unknown>[] = []
    const report = {
      id: 'interrupted', report_type: 'monthly', provider_id: 'provider',
      provider_name: '演示分析服务', model: 'fixture',
      period_start: '2026-10-01', period_end: '2026-10-28',
      status: 'running', snapshot_json: '{}', content_json: '',
      created_at: '2026-10-28T04:00:00Z', updated_at: '2026-10-28T04:00:00Z',
    }
    const result = {
      ...report, id: 'retried', status: 'completed',
      content_json: JSON.stringify({ title: '重新生成的合成报告', summary: '只用于恢复流程验证，不接入真实模型。', suggestions: [] }),
    }
    await page.route('**/api/v1/ai/reports', route => route.fulfill({
      json: { code: 0, data: completed ? [result, { ...report, status: 'failed' }] : [{
        ...report, status: running ? 'running' : 'failed',
        error_message: running ? '' : '演示：原任务已中断，请确认后重试',
      }] },
    }))
    await page.route('**/api/v1/ai/reports/generate', async route => {
      expect(route.request().method()).toBe('POST')
      generated.push(route.request().postDataJSON())
      completed = true
      await route.fulfill({ json: { code: 0, data: result } })
    })
    await page.goto('/#/ai')
    await expect(page.getByRole('heading', { name: '正在分析你的账本', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '新建分析', exact: true })).toBeDisabled()
    expect(generated).toHaveLength(0)
    running = false
    await page.getByRole('button', { name: '检查报告状态', exact: true }).click()
    const retry = page.getByRole('button', { name: '重新尝试', exact: true })
    await expect(retry).toBeEnabled()
    await expect(page.getByRole('button', { name: '新建分析', exact: true })).toBeEnabled()
    expect(generated).toHaveLength(0)
    await retry.click()
    const dialog = page.getByRole('dialog', { name: '新建分析', exact: true })
    await expect(dialog.getByLabel('开始日期', { exact: true })).toHaveValue('2026-10-01')
    await expect(dialog.getByLabel('结束日期', { exact: true })).toHaveValue('2026-10-28')
    await expect(dialog.locator('..')).toHaveCSS('opacity', '1')
    expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: info.outputPath(`ai-interruption-${width}-${theme}.png`) })
    await dialog.getByRole('button', { name: '开始分析', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('heading', { name: '重新生成的合成报告', exact: true })).toBeVisible()
    expect(generated).toHaveLength(1)
    expect(generated[0]).toMatchObject({ report_type: 'monthly', provider_id: 'provider', period_start: '2026-10-01', period_end: '2026-10-28' })
    expect(errors).toEqual([])
  })
}
