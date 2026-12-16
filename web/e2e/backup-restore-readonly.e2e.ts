import { expect, test } from '@playwright/test'
import { financeFixture } from './fixtures/financeApp'

// Only the existing Vite origin is used. Every API call is intercepted by the
// existing fixture; restore POSTs below never reach the current ledger.
for (const width of [390, 834, 1440]) for (const theme of ['light', 'dark']) {
  test(`restore reconciliation, legacy notice and focus ${width} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 960 })
    const errors = await financeFixture(page, 'top', { clock: false })
    await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
    let operation = ''
    let state = 'unknown'
    let writes = 0
    let rejected = false
    await page.route('**/api/v1/restore**', async route => {
      const request = route.request()
      if (request.method() === 'POST') {
        writes++
        operation = request.headers()['x-restore-operation-id'] || ''
        expect(operation).toMatch(/^[0-9a-f-]{36}$/)
        if (rejected) return route.fulfill({ status: 413, json: { code: 41300, message: '备份文件超过恢复大小限制', data: { operation_id: operation, state: 'not_committed' } } })
        return route.abort('failed') // server outcome must be checked, not retried
      }
      expect(new URL(request.url()).pathname).toBe(`/api/v1/restore/${operation}`)
      await route.fulfill({ json: { code: 0, data: { operation_id: operation, state, warnings: ['旧备份缺少导入去重依据，请核对后再导入。'] } } })
    })
    await page.goto('/#/settings')
    const trigger = page.getByRole('button', { name: /恢复备份/ }).first()
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: '恢复备份', exact: true })
    const chooser = dialog.getByRole('button', { name: '选择 JSON 备份文件', exact: true })
    await expect(chooser).toBeEnabled()
    await chooser.focus(); await expect(chooser).toBeFocused()
    await dialog.locator('input[type=file]').setInputFiles({ name: 'synthetic-legacy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: '2.4', transactions: [] })) })
    await expect(dialog.getByRole('note').filter({ hasText: '旧备份' })).toBeVisible()
    await expect(dialog.getByRole('note').filter({ hasText: '未识别到附件文件内容' })).toBeVisible()
    await expect(dialog.getByRole('region', { name: '本文件包含的数据', exact: true })).toContainText('交易')
    await dialog.getByRole('button', { name: '开始恢复', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '核对恢复结果', exact: true })).toBeEnabled()
    await expect(dialog.getByText('恢复结果尚未确认', { exact: true })).toBeVisible()
    await expect(dialog.getByRole('button', { name: '开始恢复' })).toHaveCount(0)
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await expect(trigger).toBeFocused()
    await expect(trigger).toHaveAccessibleDescription('待核对')
    await expect(trigger).not.toContainText('synthetic-legacy.json')
    await page.screenshot({ path: info.outputPath(`settings-${width}-${theme}.png`) })
    await trigger.click()
    await expect(dialog.getByText('synthetic-legacy.json', { exact: true })).toBeVisible()
    expect(writes).toBe(1)
    state = 'committed_pending'
    await dialog.getByRole('button', { name: '核对恢复结果', exact: true }).click()
    await expect(dialog.getByText('账本已恢复，附件待恢复', { exact: true })).toBeVisible()
    // Wait for the existing sheet entrance to settle before measuring its final
    // safe-area bounds; a partially translated animation is not a layout result.
    await expect.poll(async () => { const r = await dialog.boundingBox(); return r ? r.y + r.height : Infinity }).toBeLessThanOrEqual(961)
    const box = await dialog.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1)
    expect(box!.y + box!.height).toBeLessThanOrEqual(961)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    const checkButton = dialog.getByRole('button', { name: '核对恢复结果', exact: true })
    const iconBox = await checkButton.locator('svg').boundingBox()
    const textBox = await checkButton.locator('span').boundingBox()
    expect(iconBox).not.toBeNull(); expect(textBox).not.toBeNull()
    expect(Math.abs(iconBox!.y + iconBox!.height / 2 - textBox!.y - textBox!.height / 2)).toBeLessThan(2)
    await page.screenshot({ path: info.outputPath(`restore-pending-${width}-${theme}.png`) })
    state = 'completed'
    await dialog.getByRole('button', { name: '核对恢复结果', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '完成并刷新', exact: true })).toBeVisible()
    await expect(dialog).toContainText('旧备份缺少导入去重依据')
    await dialog.getByRole('button', { name: '完成并刷新', exact: true }).click()
    await expect(trigger).toBeVisible()
    await expect(trigger).not.toContainText('待核对')
    await trigger.click()
    await expect(dialog.getByRole('button', { name: '选择 JSON 备份文件', exact: true })).toBeEnabled()
    state = 'not_committed'
    rejected = true
    await dialog.locator('input[type=file]').setInputFiles({ name: 'synthetic-new.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: '2.8', transactions: [] })) })
    await expect(dialog.getByRole('note').filter({ hasText: '旧备份' })).toHaveCount(0)
    await expect(dialog.getByRole('note').filter({ hasText: '未识别到附件文件内容' })).toBeVisible()
    await dialog.getByRole('button', { name: '开始恢复', exact: true }).click()
    await expect(dialog.getByText('本次恢复未执行', { exact: true })).toBeVisible()
    await expect(dialog.getByRole('alert')).toContainText('超过恢复大小限制')
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await trigger.click()
    await expect(dialog.getByText('本次恢复未执行', { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: '重新选择文件', exact: true }).click()
    await expect(chooser).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    expect(writes).toBe(2)
    expect(errors).toEqual([])
  })
}

test('two tabs cannot claim two restore operations while the browser guard is busy', async ({ page, context }) => {
  const second = await context.newPage()
  const errors = await financeFixture(page, 'top', { clock: false })
  const otherErrors = await financeFixture(second, 'top', { clock: false })
  let writes = 0
  for (const tab of [page, second]) {
    await tab.route('**/api/v1/restore**', async route => {
      if (route.request().method() === 'POST') { writes++; return route.abort('failed') }
      const id = new URL(route.request().url()).pathname.split('/').pop()
      return route.fulfill({ json: { code: 0, data: { operation_id: id, state: 'unknown' } } })
    })
    await tab.goto('/#/settings')
    await tab.getByRole('button', { name: /恢复备份/ }).first().click()
    const dialog = tab.getByRole('dialog', { name: '恢复备份', exact: true })
    await expect(dialog.getByRole('button', { name: '选择 JSON 备份文件', exact: true })).toBeEnabled()
    await dialog.locator('input[type=file]').setInputFiles({ name: 'synthetic.json', mimeType: 'application/json', buffer: Buffer.from('{"version":"2.8","transactions":[]}') })
  }
  // Hold a genuine readwrite transaction in one tab. Neither tab may send a
  // restore until its operation claim has obtained this cross-tab exclusion.
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open('personal-ledger-restore-guard', 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore('guard')
    opening.onerror = () => reject(opening.error)
    opening.onsuccess = () => {
      const db = opening.result
      const tx = db.transaction('guard', 'readwrite')
      let hold = true
      Object.assign(window, { releaseRestoreGuard: () => { hold = false } })
      const poll = () => { tx.objectStore('guard').get('test').onsuccess = () => { resolve(); if (hold) poll() } }
      tx.oncomplete = () => db.close()
      poll()
    }
  }))
  try {
    await Promise.all([page, second].map(tab => tab.getByRole('dialog').getByRole('button', { name: '开始恢复', exact: true }).click()))
    for (const tab of [page, second]) await expect(tab.getByRole('dialog').getByRole('button', { name: '处理中…', exact: true })).toBeDisabled()
    expect(writes).toBe(0)
  } finally {
    await page.evaluate(() => { (window as unknown as { releaseRestoreGuard: () => void }).releaseRestoreGuard() })
  }
  for (const tab of [page, second]) await expect(tab.getByRole('dialog').getByRole('button', { name: '核对恢复结果', exact: true })).toBeEnabled()
  expect(writes).toBe(1)
  expect(errors).toEqual([]); expect(otherErrors).toEqual([])
  await second.close()
})
