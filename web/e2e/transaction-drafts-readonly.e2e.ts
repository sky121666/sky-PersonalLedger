import { expect, type Page } from '@playwright/test'
import { test } from './fixtures/isolatedLedgerTest'
import { financeFixture } from './fixtures/financeApp'

test.use({ serviceWorkers: 'block' })

async function setup(page: Page, width: number, theme: 'light' | 'dark') {
  await page.setViewportSize({ width, height: 900 })
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
  await page.addInitScript(theme => localStorage.setItem('theme', theme), theme)
  // WebKit's protocol omits file bytes from request.postDataBuffer(). Observe
  // the actual XHR FormData without modifying or postponing its transmission.
  await page.addInitScript(() => {
    ;(window as any).fixtureUploadBytes = []
    const send = XMLHttpRequest.prototype.send
    XMLHttpRequest.prototype.send = function(body) {
      if (body instanceof FormData && body.get('file') instanceof Blob) {
        ;(window as any).fixtureUploadBytes.push((body.get('file') as Blob).text())
      }
      return send.call(this, body)
    }
  })
  return financeFixture(page, 'top', { clock: false })
}
async function uploadBytes(page: Page): Promise<string[]> {
  return page.evaluate(() => Promise.all((window as any).fixtureUploadBytes))
}

async function openNew(page: Page) {
  await page.getByRole('button', { name: '记一笔', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '新增交易', exact: true })
  await expect(dialog.locator('#transaction-amount')).toBeEnabled()
  return dialog
}

const detail = {
  id: 'transaction', type: 'expense', amount: 120, account_id: 'bank', category_id: 'food',
  transaction_date: '2026-11-03T12:00:00+08:00', remark: '原备注', tags: '[]',
  images: '["928/transactions/transaction/original.pdf"]', edit_version: 'original-version',
}
async function openEdit(page: Page) {
  await page.getByRole('button', { name: '查看交易 家庭采购', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '编辑交易', exact: true })
  await expect(editor.locator('#transaction-amount')).toBeEnabled()
  return editor
}
async function waitSaved(page: Page) {
  await expect(page.getByRole('dialog').filter({ has: page.locator('#transaction-form') })
    .getByRole('status').filter({ hasText: '草稿已保存在此浏览器' })).toBeVisible()
}
async function resumeEdit(page: Page) {
  await page.getByRole('button', { name: '继续记账', exact: true }).click()
  await page.getByRole('button', { name: '恢复编辑交易草稿', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '编辑交易', exact: true })
  await expect(editor.locator('#transaction-amount')).toBeEnabled()
  return editor
}

for (const width of [390, 1440]) for (const theme of ['light', 'dark'] as const) {
  test(`unsaved transaction survives refresh at ${width} ${theme}`, async ({ page }) => {
    const errors = await setup(page, width, theme)
    await page.goto('/#/transactions')
    const dialog = await openNew(page)
    await dialog.locator('#transaction-amount').fill('28.5')
    await dialog.getByRole('button', { name: '选择餐饮分类', exact: true }).click()
    await dialog.locator('#transaction-remark').fill('刷新后继续这笔记账')
    await expect(dialog.getByRole('status').filter({ hasText: '草稿已保存在此浏览器' })).toBeVisible()
    await page.reload()
    const restored = await openNew(page)
    await expect(restored.locator('#transaction-remark')).toHaveValue('刷新后继续这笔记账')
    await expect(restored.locator('#transaction-amount')).toHaveValue('28.5')
    expect(errors).toEqual([])
  })

  test(`user drafts remain isolated after relogin at ${width} ${theme}`, async ({ page }) => {
    const errors = await setup(page, width, theme)
    let userId = 928
    await page.route('**/api/v1/auth/profile', route => route.fulfill({
      json: { code: 0, data: { id: userId, username: `user-${userId}` } },
    }))
    await page.goto('/#/transactions')
    const a = await openNew(page)
    await a.locator('#transaction-remark').fill('只属于用户A的草稿')
    await waitSaved(page)
    userId = 929
    await page.reload()
    const b = await openNew(page)
    await expect(b.locator('#transaction-remark')).toHaveValue('')
    await expect(page.getByText('只属于用户A的草稿', { exact: true })).toHaveCount(0)
    await b.locator('#transaction-remark').fill('只属于用户B的草稿')
    await waitSaved(page)
    userId = 928
    await page.reload()
    const restored = await openNew(page)
    await expect(restored.locator('#transaction-remark')).toHaveValue('只属于用户A的草稿')
    expect(errors).toEqual([])
  })

  test(`failed attachment and save retry retain bytes and revision at ${width} ${theme}`, async ({ page }, info) => {
    const errors = await setup(page, width, theme)
    const puts: Record<string, unknown>[] = []
    const uploads: Buffer[] = []
    const deletes: string[] = []
    await page.route('**/api/v1/transactions/transaction', async route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { code: 0, data: detail } })
      puts.push(route.request().postDataJSON())
      if (puts.length === 1) return route.fulfill({ status: 503, json: { code: 50300, message: '模拟保存暂不可用' } })
      return route.fulfill({ json: { code: 0, data: {} } })
    })
    await page.route(url => url.pathname === '/api/v1/upload', route => {
      if (route.request().method() === 'DELETE') {
        deletes.push(route.request().url())
        return route.fulfill({ json: { code: 0, data: {} } })
      }
      uploads.push(route.request().postDataBuffer()!)
      if (uploads.length === 1) return route.fulfill({ status: 503, json: { code: 50300, message: '模拟上传暂不可用' } })
      return route.fulfill({ json: { code: 0, data: { path: '928/transactions/transaction/new.pdf', filename: 'new.pdf' } } })
    })
    await page.route('**/api/v1/upload/download?**', route => route.fulfill({ body: '%PDF-fixture', contentType: 'application/pdf' }))
    await page.goto('/#/transactions')
    let editor = await openEdit(page)
    await editor.locator('#transaction-remark').fill('附件与更正草稿')
    await editor.locator('input[type="file"][aria-label="上传凭证附件"]').setInputFiles({
      name: 'new.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-durable-draft-bytes'),
    })
    await expect(editor.getByRole('button', { name: '重试上传 new.pdf', exact: true })).toBeVisible()
    await waitSaved(page)
    await page.reload()
    editor = await resumeEdit(page)
    await expect(editor.locator('#transaction-remark')).toHaveValue('附件与更正草稿')
    await expect(editor.getByRole('button', { name: '下载附件 original.pdf', exact: true })).toBeVisible()
    await editor.getByRole('button', { name: '重试上传 new.pdf', exact: true }).click()
    await expect(editor.getByRole('button', { name: '下载附件 new.pdf', exact: true })).toBeVisible()
    expect(uploads).toHaveLength(2)
    expect((await uploadBytes(page))[0]).toBe('%PDF-durable-draft-bytes')
    await editor.getByRole('button', { name: '保存记录', exact: true }).click()
    await expect.poll(() => puts.length).toBe(1)
    await expect(editor.getByRole('button', { name: '保存记录', exact: true })).toBeEnabled()
    expect(deletes).toEqual([])
    await page.reload()
    editor = await resumeEdit(page)
    const attachment = editor.getByRole('button', { name: '下载附件 new.pdf', exact: true })
    await expect(attachment).toBeVisible()
    await attachment.scrollIntoViewIfNeeded()
    const attachmentBox = await attachment.boundingBox()
    const saveBox = await editor.getByRole('button', { name: '保存记录', exact: true }).boundingBox()
    expect(attachmentBox).not.toBeNull()
    expect(saveBox).not.toBeNull()
    expect(attachmentBox!.y + attachmentBox!.height).toBeLessThanOrEqual(saveBox!.y)
    await page.screenshot({ path: info.outputPath('recovered-attachments.png') })
    await editor.getByRole('button', { name: '保存记录', exact: true }).click()
    await expect(editor).toHaveCount(0)
    expect(puts).toHaveLength(2)
    expect(puts[1]).toEqual(puts[0])
    expect(puts[1]!.expected_revision).toBe('original-version')
    expect(puts[1]!.images).toBe('["928/transactions/transaction/original.pdf","928/transactions/transaction/new.pdf"]')
    await page.reload()
    await expect(page.getByRole('button', { name: '继续记账', exact: true })).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test(`restored edit never adopts a newer revision at ${width} ${theme}`, async ({ page }) => {
    const errors = await setup(page, width, theme)
    let revision = 'original-version'
    await page.route('**/api/v1/transactions/transaction', route => {
      expect(route.request().method()).toBe('GET')
      return route.fulfill({ json: { code: 0, data: { ...detail, edit_version: revision } } })
    })
    await page.goto('/#/transactions')
    let editor = await openEdit(page)
    await editor.locator('#transaction-remark').fill('不能覆盖另一处的修改')
    await waitSaved(page)
    revision = 'updated-elsewhere'
    await page.reload()
    editor = await resumeEdit(page)
    await expect(editor.locator('#transaction-remark')).toHaveValue('不能覆盖另一处的修改')
    await expect(editor.getByRole('alert')).toContainText('没有覆盖最新交易')
    await expect(editor.getByRole('button', { name: '保存记录', exact: true })).toBeDisabled()
    expect(errors).toEqual([])
  })
}

for (const width of [390, 1440]) {
  test(`user switches isolate pending requests and saved attachment bytes at ${width}`, async ({ page }) => {
    const errors = await setup(page, width, 'dark')
    let userId = 928
    await page.route('**/api/v1/auth/profile', route => route.fulfill({
      json: { code: 0, data: { id: userId, username: `user-${userId}` } },
    }))
    await page.route('**/api/v1/transactions/transaction', route => route.fulfill({ json: { code: 0, data: detail } }))
    await page.route(url => url.pathname === '/api/v1/upload', route => route.fulfill({
      status: 503, json: { code: 50300, message: '模拟附件服务不可用' },
    }))
    const creates: Record<string, unknown>[] = []
    await page.route(url => url.pathname === '/api/v1/transactions', route => {
      if (route.request().method() !== 'POST') return route.fallback()
      creates.push(route.request().postDataJSON())
      return route.abort('failed')
    })
    await page.goto('/#/transactions')
    let editor = await openEdit(page)
    await editor.locator('input[type="file"][aria-label="上传凭证附件"]').setInputFiles({
      name: 'user-a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-user-a-private-bytes'),
    })
    await expect(editor.getByRole('button', { name: '重试上传 user-a.pdf', exact: true })).toBeVisible()
    await waitSaved(page)
    await page.reload()
    const first = await openNew(page)
    await first.locator('#transaction-amount').fill('19.5')
    await first.getByRole('button', { name: '选择餐饮分类', exact: true }).click()
    await first.locator('#transaction-remark').fill('用户A原待确认请求')
    await first.getByRole('button', { name: '保存记录', exact: true }).click()
    await expect(first.getByRole('button', { name: '确认上次记账结果', exact: true })).toBeEnabled()
    expect(creates).toHaveLength(1)
    userId = 929
    await page.reload()
    await expect(page.getByRole('button', { name: '继续记账', exact: true })).toHaveCount(0)
    editor = await openEdit(page)
    await expect(editor.getByRole('button', { name: '重试上传 user-a.pdf', exact: true })).toHaveCount(0)
    await editor.getByRole('button', { name: '关闭交易表单', exact: true }).click()
    const second = await openNew(page)
    await expect(second.locator('#transaction-remark')).toHaveValue('')
    await expect(second.locator('#transaction-amount')).toBeEnabled()
    await second.locator('#transaction-remark').fill('用户B独立草稿')
    await waitSaved(page)
    userId = 928
    await page.reload()
    await page.getByRole('button', { name: '记一笔', exact: true }).click()
    const restored = page.getByRole('dialog', { name: '新增交易', exact: true })
    await expect(restored.locator('#transaction-remark')).toHaveValue('用户A原待确认请求')
    await expect(restored.locator('#transaction-amount')).toHaveValue('19.5')
    await expect(restored.locator('#transaction-amount')).toBeDisabled()
    await restored.getByRole('button', { name: '关闭交易表单', exact: true }).click()
    editor = await resumeEdit(page)
    await expect(editor.getByRole('button', { name: '重试上传 user-a.pdf', exact: true })).toBeVisible()
    expect(creates).toHaveLength(1)
    expect(errors).toEqual([])
  })

  test(`successful request with failed local completion retries its original identity at ${width}`, async ({ page }) => {
    const errors = await setup(page, width, 'light')
    await page.addInitScript(() => {
      const remove = IDBObjectStore.prototype.delete
      ;(window as any).draftCompletionUnavailable = false
      IDBObjectStore.prototype.delete = function(key) {
        if ((window as any).draftCompletionUnavailable && this.name === 'records') throw new DOMException('simulated durable completion failure', 'QuotaExceededError')
        return remove.call(this, key)
      }
    })
    const creates: Record<string, unknown>[] = []
    await page.route(url => url.pathname === '/api/v1/transactions', async route => {
      if (route.request().method() !== 'POST') return route.fallback()
      creates.push(route.request().postDataJSON())
      if (creates.length === 1) await page.evaluate(() => { (window as any).draftCompletionUnavailable = true })
      return route.fulfill({ json: { code: 0, data: { id: 'synthetic-saved' } } })
    })
    await page.goto('/#/transactions')
    let editor = await openNew(page)
    await editor.locator('#transaction-amount').fill('18.5')
    await editor.getByRole('button', { name: '选择餐饮分类', exact: true }).click()
    await editor.locator('#transaction-remark').fill('成功响应后本地存储失败')
    await editor.getByRole('button', { name: '保存记录', exact: true }).click()
    await expect(editor.getByRole('button', { name: '确认上次记账结果', exact: true })).toBeEnabled()
    await page.evaluate(() => { (window as any).draftCompletionUnavailable = false })
    await page.reload()
    await page.getByRole('button', { name: '记一笔', exact: true }).click()
    editor = page.getByRole('dialog', { name: '新增交易', exact: true })
    await expect(editor.locator('#transaction-remark')).toHaveValue('成功响应后本地存储失败')
    await editor.getByRole('button', { name: '确认上次记账结果', exact: true }).click()
    await expect(editor).toHaveCount(0)
    expect(creates).toHaveLength(2)
    expect(creates[1]).toEqual(creates[0])
    await page.reload()
    await expect(page.getByRole('button', { name: '继续记账', exact: true })).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test(`consumed draft cannot create another transaction in a stale tab at ${width}`, async ({ page, context }) => {
    const errors = await setup(page, width, 'dark')
    const requests: Record<string, unknown>[] = []
    const installCreate = async (target: Page) => target.route(url => url.pathname === '/api/v1/transactions', route => {
      if (route.request().method() !== 'POST') return route.fallback()
      requests.push(route.request().postDataJSON())
      return route.fulfill({ json: { code: 0, data: { id: 'synthetic-saved' } } })
    })
    await installCreate(page)
    await page.goto('/#/transactions')
    const first = await openNew(page)
    await first.locator('#transaction-amount').fill('28.5')
    await first.getByRole('button', { name: '选择餐饮分类', exact: true }).click()
    await first.locator('#transaction-remark').fill('只应保存一次的草稿')
    await waitSaved(page)
    const other = await context.newPage()
    try {
      const otherErrors = await setup(other, width, 'dark')
      await installCreate(other)
      await other.goto('/#/transactions')
      const stale = await openNew(other)
      await expect(stale.locator('#transaction-remark')).toHaveValue('只应保存一次的草稿')
      await first.getByRole('button', { name: '保存记录', exact: true }).click()
      await expect(first).toHaveCount(0)
      await stale.getByRole('button', { name: '保存记录', exact: true }).click()
      await expect(other.getByText('另一处编辑已更新此草稿。当前输入仍在，请关闭后重新打开核对，未覆盖另一份草稿。', { exact: true })).toBeVisible()
      expect(requests).toHaveLength(1)
      await expect(stale.locator('#transaction-remark')).toHaveValue('只应保存一次的草稿')
      expect(errors).toEqual([])
      expect(otherErrors).toEqual([])
    } finally { await other.close() }
  })

  test(`another tab cannot substitute its pending request for different input at ${width}`, async ({ page, context }) => {
    const errors = await setup(page, width, 'light')
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const requests: Record<string, unknown>[] = []
    await page.route(url => url.pathname === '/api/v1/transactions', async route => {
      if (route.request().method() !== 'POST') return route.fallback()
      requests.push(route.request().postDataJSON())
      await gate
      return route.fulfill({ json: { code: 0, data: { id: 'synthetic-saved' } } })
    })
    await page.goto('/#/transactions')
    const first = await openNew(page)
    await first.locator('#transaction-amount').fill('28.5')
    await first.getByRole('button', { name: '选择餐饮分类', exact: true }).click()
    await first.locator('#transaction-remark').fill('正在发送的内容')
    await waitSaved(page)
    const other = await context.newPage()
    try {
      const otherErrors = await setup(other, width, 'light')
      await other.goto('/#/transactions')
      const editing = await openNew(other)
      await first.getByRole('button', { name: '保存记录', exact: true }).click()
      await expect.poll(() => requests.length).toBe(1)
      await editing.locator('#transaction-remark').fill('另一处尚未发送的不同内容')
      await expect(editing.getByRole('alert')).toContainText('另一处正在确认这笔记账')
      await expect(editing.getByRole('button', { name: '保存记录', exact: true })).toBeDisabled()
      release()
      await expect(first).toHaveCount(0)
      await expect(editing.locator('#transaction-remark')).toHaveValue('另一处尚未发送的不同内容')
      expect(requests).toHaveLength(1)
      expect(errors).toEqual([])
      expect(otherErrors).toEqual([])
    } finally { release(); await other.close() }
  })

  test(`reverting edited fields persists their current value at ${width}`, async ({ page }) => {
    const errors = await setup(page, width, 'dark')
    await page.route('**/api/v1/transactions/transaction', route => route.fulfill({ json: { code: 0, data: detail } }))
    await page.goto('/#/transactions')
    let editor = await openEdit(page)
    await editor.locator('#transaction-remark').fill('不应恢复这个中间值')
    await waitSaved(page)
    await editor.locator('#transaction-remark').fill('原备注')
    await waitSaved(page)
    await page.reload()
    editor = await resumeEdit(page)
    await expect(editor.locator('#transaction-remark')).toHaveValue('原备注')
    expect(errors).toEqual([])
  })

  test(`attachment-only storage failure cannot silently discard the file at ${width}`, async ({ page }) => {
    const errors = await setup(page, width, 'light')
    await page.addInitScript(() => {
      const put = IDBObjectStore.prototype.put
      ;(window as any).draftWriteUnavailable = false
      IDBObjectStore.prototype.put = function(...args: Parameters<IDBObjectStore['put']>) {
        if ((window as any).draftWriteUnavailable && this.name === 'records') throw new DOMException('simulated quota', 'QuotaExceededError')
        return put.apply(this, args)
      }
    })
    let uploads = 0
    await page.route('**/api/v1/transactions/transaction', route => route.fulfill({ json: { code: 0, data: detail } }))
    await page.route(url => url.pathname === '/api/v1/upload', route => {
      expect(route.request().method()).toBe('POST')
      uploads++
      return route.fulfill({ json: { code: 0, data: { path: '928/transactions/transaction/retained.pdf' } } })
    })
    await page.goto('/#/transactions')
    let editor = await openEdit(page)
    await page.evaluate(() => { (window as any).draftWriteUnavailable = true })
    await editor.locator('input[type="file"][aria-label="上传凭证附件"]').setInputFiles({
      name: 'retained.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-only-memory-copy'),
    })
    await expect(editor.getByRole('alert')).toBeVisible()
    expect(uploads).toBe(0)
    await editor.getByRole('button', { name: '关闭交易表单', exact: true }).click()
    const confirm = page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true })
    await expect(confirm).toBeVisible()
    await expect(confirm.getByRole('button', { name: '保留草稿并关闭', exact: true })).toBeDisabled()
    await confirm.getByRole('button', { name: '继续编辑', exact: true }).click()
    await page.evaluate(() => { (window as any).draftWriteUnavailable = false })
    await editor.getByRole('button', { name: '重试保存草稿', exact: true }).click()
    await waitSaved(page)
    await page.reload()
    editor = await resumeEdit(page)
    await editor.getByRole('button', { name: '重试上传 retained.pdf', exact: true }).click()
    await expect(editor.getByRole('button', { name: '下载附件 retained.pdf', exact: true })).toBeVisible()
    expect(await uploadBytes(page)).toEqual(['%PDF-only-memory-copy'])
    expect(uploads).toBe(1)
    expect(errors).toEqual([])
  })

  test(`removing a draft attachment during another upload stays removed at ${width}`, async ({ page }) => {
    const errors = await setup(page, width, 'dark')
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let uploads = 0
    await page.route('**/api/v1/transactions/transaction', route => route.fulfill({ json: { code: 0, data: detail } }))
    await page.route(url => url.pathname === '/api/v1/upload', async route => {
      expect(route.request().method()).toBe('POST')
      uploads++
      const number = uploads
      if (number === 2) await gate
      return route.fulfill({ json: { code: 0, data: { path: `928/transactions/transaction/file-${number}.pdf` } } })
    })
    try {
      await page.goto('/#/transactions')
      const editor = await openEdit(page)
      await editor.locator('input[type="file"][aria-label="上传凭证附件"]').setInputFiles({
        name: 'first.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-first'),
      })
      await expect(editor.getByRole('button', { name: '下载附件 file-1.pdf', exact: true })).toBeVisible()
      await expect(editor.getByRole('button', { name: '上传凭证附件', exact: true })).toBeEnabled()
      await editor.locator('input[type="file"][aria-label="上传凭证附件"]').setInputFiles({
        name: 'second.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-second'),
      })
      await expect.poll(() => uploads).toBe(2)
      await editor.getByRole('button', { name: '移除附件 file-1.pdf', exact: true }).click()
      await expect(editor.getByRole('button', { name: '下载附件 file-1.pdf', exact: true })).toHaveCount(0)
      release()
      await expect(editor.getByRole('button', { name: '下载附件 file-2.pdf', exact: true })).toBeVisible()
      await expect(editor.getByRole('button', { name: '下载附件 file-1.pdf', exact: true })).toHaveCount(0)
      await waitSaved(page)
      await page.reload()
      const restored = await resumeEdit(page)
      await expect(restored.getByRole('button', { name: '下载附件 file-1.pdf', exact: true })).toHaveCount(0)
      await expect(restored.getByRole('button', { name: '下载附件 file-2.pdf', exact: true })).toBeVisible()
      expect(errors).toEqual([])
    } finally { release() }
  })

  test(`missing uploaded draft attachment is recovered before saving at ${width}`, async ({ page }) => {
    const errors = await setup(page, width, 'light')
    const uploads: Buffer[] = [], puts: Record<string, unknown>[] = []
    await page.route('**/api/v1/transactions/transaction', route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { code: 0, data: detail } })
      puts.push(route.request().postDataJSON())
      return route.fulfill({ json: { code: 0, data: {} } })
    })
    await page.route(url => url.pathname === '/api/v1/upload', route => {
      expect(route.request().method()).toBe('POST')
      uploads.push(route.request().postDataBuffer()!)
      return route.fulfill({ json: { code: 0, data: { path: `928/transactions/transaction/draft-${uploads.length}.pdf` } } })
    })
    await page.route('**/api/v1/upload/download?**', route => route.fulfill({ status: 404, json: { code: 40400, message: '模拟孤立附件已清理' } }))
    await page.goto('/#/transactions')
    let editor = await openEdit(page)
    await editor.locator('input[type="file"][aria-label="上传凭证附件"]').setInputFiles({
      name: 'proof.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-local-draft-recovery'),
    })
    await expect(editor.getByRole('button', { name: '下载附件 draft-1.pdf', exact: true })).toBeVisible()
    await waitSaved(page)
    await page.reload()
    editor = await resumeEdit(page)
    await editor.getByRole('button', { name: '保存记录', exact: true }).click()
    await expect(editor).toHaveCount(0)
    expect(uploads).toHaveLength(2)
    expect((await uploadBytes(page))[0]).toBe('%PDF-local-draft-recovery')
    expect(puts).toHaveLength(1)
    expect(puts[0]!.images).toBe('["928/transactions/transaction/original.pdf","928/transactions/transaction/draft-2.pdf"]')
    expect(puts[0]!.expected_revision).toBe('original-version')
    expect(errors).toEqual([])
  })

  test(`stale tab cannot overwrite a newer draft at ${width}`, async ({ page, context }) => {
    const errors = await setup(page, width, 'light')
    await page.goto('/#/transactions')
    const first = await openNew(page)
    const other = await context.newPage()
    try {
      const otherErrors = await setup(other, width, 'light')
      await other.goto('/#/transactions')
      const stale = await openNew(other)
      await first.locator('#transaction-remark').fill('第一处已经保存的草稿')
      await waitSaved(page)
      await stale.locator('#transaction-remark').fill('第二处的新输入')
      await expect(stale.getByRole('alert')).toContainText('另一处编辑已更新此草稿')
      await expect(stale.locator('#transaction-remark')).toHaveValue('第二处的新输入')
      await expect(stale.getByRole('button', { name: '保存记录', exact: true })).toBeDisabled()
      await stale.getByRole('button', { name: '关闭交易表单', exact: true }).click()
      await other.getByRole('dialog', { name: '放弃未保存的修改？', exact: true })
        .getByRole('button', { name: '放弃修改', exact: true }).click()
      await expect(stale).toHaveCount(0)
      await expect(other.getByRole('button', { name: '记一笔', exact: true })).toBeFocused()
      const reopened = await openNew(other)
      await expect(reopened.locator('#transaction-remark')).toHaveValue('第一处已经保存的草稿')
      await first.getByRole('button', { name: '关闭交易表单', exact: true }).click()
      await page.getByRole('button', { name: '保留草稿并关闭', exact: true }).click()
      await page.reload()
      const restored = await openNew(page)
      await expect(restored.locator('#transaction-remark')).toHaveValue('第一处已经保存的草稿')
      expect(errors).toEqual([])
      expect(otherErrors).toEqual([])
    } finally { await other.close() }
  })

  test(`a copied legacy request cannot reappear after another tab confirms it at ${width}`, async ({ page, context }) => {
    const errors = await setup(page, width, 'dark')
    const key = '12345678-1234-1234-1234-123456789abc'
    const legacy = { version: 1, userId: 928, key, attempt: 1, payload: {
      type: 'expense', amount: 18.5, account_id: 'bank', category_id: 'food',
      transaction_date: '2026-11-03T04:00:00Z', remark: '旧版原待确认记账', idempotency_key: key,
    } }
    await page.addInitScript(record => sessionStorage.setItem(
      'personal-ledger:transaction-write:v1:928', JSON.stringify(record)), legacy)
    let creates = 0
    await page.route(url => url.pathname === '/api/v1/transactions', route => {
      if (route.request().method() !== 'POST') return route.fallback()
      creates++
      expect(route.request().postDataJSON()).toEqual(legacy.payload)
      return route.fulfill({ json: { code: 0, data: { id: 'synthetic-confirmed' } } })
    })
    await page.goto('/#/transactions')
    await page.getByRole('button', { name: '记一笔', exact: true }).click()
    const editor = page.getByRole('dialog', { name: '新增交易', exact: true })
    await expect(editor.getByRole('button', { name: '确认上次记账结果', exact: true })).toBeEnabled()
    await editor.getByRole('button', { name: '确认上次记账结果', exact: true }).click()
    await expect(editor).toHaveCount(0)
    const other = await context.newPage()
    try {
      const otherErrors = await setup(other, width, 'dark')
      await other.addInitScript(record => sessionStorage.setItem(
        'personal-ledger:transaction-write:v1:928', JSON.stringify(record)), legacy)
      await other.goto('/#/transactions')
      const fresh = await openNew(other)
      await expect(fresh.locator('#transaction-remark')).toHaveValue('')
      await expect(fresh.getByRole('button', { name: '确认上次记账结果', exact: true })).toHaveCount(0)
      expect(creates).toBe(1)
      expect(errors).toEqual([])
      expect(otherErrors).toEqual([])
    } finally { await other.close() }
  })

  test(`ending a legacy confirmation restores a separate unsent draft at ${width}`, async ({ page }) => {
    const errors = await setup(page, width, 'light')
    await page.goto('/#/transactions')
    let editor = await openNew(page)
    await editor.locator('#transaction-amount').fill('42')
    await editor.getByRole('button', { name: '选择餐饮分类', exact: true }).click()
    await editor.locator('#transaction-remark').fill('独立的尚未提交草稿')
    await waitSaved(page)
    const key = '12345678-1234-1234-1234-123456789abc'
    await page.evaluate(key => sessionStorage.setItem('personal-ledger:transaction-write:v1:928', JSON.stringify({
      version: 1, userId: 928, key, attempt: 1, payload: {
        type: 'expense', amount: 18.5, account_id: 'bank', category_id: 'food',
        transaction_date: '2026-11-03T04:00:00Z', remark: '旧版待确认', idempotency_key: key,
      },
    })), key)
    const creates: Record<string, unknown>[] = []
    await page.route(url => url.pathname === '/api/v1/transactions', route => {
      if (route.request().method() !== 'POST') return route.fallback()
      creates.push(route.request().postDataJSON())
      if (creates.length === 1) return route.fulfill({
        status: 409, json: { code: 40903, message: '模拟原请求已变化，需核对' },
      })
      return route.fulfill({ json: { code: 0, data: { id: 'synthetic-new' } } })
    })
    await page.reload()
    await page.getByRole('button', { name: '记一笔', exact: true }).click()
    editor = page.getByRole('dialog', { name: '新增交易', exact: true })
    await editor.getByRole('button', { name: '确认上次记账结果', exact: true }).click()
    await editor.getByRole('button', { name: '核对后结束确认', exact: true }).click()
    await expect(editor.locator('#transaction-remark')).toHaveValue('独立的尚未提交草稿')
    await expect(editor.locator('#transaction-amount')).toHaveValue('42')
    await expect(editor.getByRole('button', { name: '保存记录', exact: true })).toBeEnabled()
    await page.reload()
    editor = await openNew(page)
    await expect(editor.locator('#transaction-remark')).toHaveValue('独立的尚未提交草稿')
    await editor.getByRole('button', { name: '保存记录', exact: true }).click()
    await expect(editor).toHaveCount(0)
    expect(creates).toHaveLength(2)
    expect(creates[0]!.idempotency_key).toBe(key)
    expect(creates[1]!.idempotency_key).not.toBe(key)
    expect(creates[1]!.amount).toBe(42)
    expect(errors).toEqual([])
  })

  test(`local storage failure is visible and retryable at ${width}`, async ({ page }) => {
    const errors = await setup(page, width, 'dark')
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.put
      ;(window as any).draftWriteUnavailable = true
      IDBObjectStore.prototype.put = function(...args: Parameters<IDBObjectStore['put']>) {
        if ((window as any).draftWriteUnavailable && this.name === 'records') throw new DOMException('simulated quota', 'QuotaExceededError')
        return original.apply(this, args)
      }
    })
    await page.goto('/#/transactions')
    const editor = await openNew(page)
    await editor.locator('#transaction-remark').fill('存储失败也保留输入')
    await expect(editor.getByRole('alert')).toBeVisible()
    await expect(editor.locator('#transaction-remark')).toHaveValue('存储失败也保留输入')
    await page.evaluate(() => { (window as any).draftWriteUnavailable = false })
    await editor.getByRole('button', { name: '重试保存草稿', exact: true }).click()
    await waitSaved(page)
    await page.reload()
    const restored = await openNew(page)
    await expect(restored.locator('#transaction-remark')).toHaveValue('存储失败也保留输入')
    expect(errors).toEqual([])
  })

  test(`browser restart restores unsent draft and the original uncertain request at ${width}`, async ({ playwright, browserName }, info) => {
    const type = playwright[browserName]
    const directory = info.outputPath('browser-profile')
    const baseURL = process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:4173'
    const options = { headless: true, baseURL, viewport: { width, height: 900 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' as const }
    const requests: Record<string, unknown>[] = []
    let context = await type.launchPersistentContext(directory, options)
    try {
      let page = context.pages()[0] || await context.newPage()
      await setup(page, width, 'dark')
      await page.goto('/#/transactions')
      let editor = await openNew(page)
      await editor.locator('#transaction-amount').fill('18.5')
      await editor.getByRole('button', { name: '选择餐饮分类', exact: true }).click()
      await editor.locator('#transaction-remark').fill('浏览器重启也保留')
      await waitSaved(page)
      await context.close()
      context = await type.launchPersistentContext(directory, options)
      page = context.pages()[0] || await context.newPage()
      await setup(page, width, 'dark')
      await page.route(url => url.pathname === '/api/v1/transactions', route => {
        if (route.request().method() !== 'POST') return route.fallback()
        requests.push(route.request().postDataJSON())
        return route.abort('failed')
      })
      await page.goto('/#/transactions')
      editor = await openNew(page)
      await expect(editor.locator('#transaction-remark')).toHaveValue('浏览器重启也保留')
      await expect(editor.locator('#transaction-amount')).toHaveValue('18.5')
      await editor.getByRole('button', { name: '保存记录', exact: true }).click()
      await expect(editor.getByRole('button', { name: '确认上次记账结果', exact: true })).toBeEnabled()
      expect(requests).toHaveLength(1)
      await context.close()
      context = await type.launchPersistentContext(directory, options)
      page = context.pages()[0] || await context.newPage()
      await setup(page, width, 'dark')
      await page.route(url => url.pathname === '/api/v1/transactions', route => {
        if (route.request().method() !== 'POST') return route.fallback()
        requests.push(route.request().postDataJSON())
        return route.fulfill({ json: { code: 0, data: { id: 'synthetic-transaction' } } })
      })
      await page.goto('/#/transactions')
      await page.getByRole('button', { name: '记一笔', exact: true }).click()
      editor = page.getByRole('dialog', { name: '新增交易', exact: true })
      await expect(editor.locator('#transaction-amount')).toHaveValue('18.5')
      await expect(editor.locator('#transaction-amount')).toBeDisabled()
      await editor.getByRole('button', { name: '确认上次记账结果', exact: true }).click()
      await expect(editor).toHaveCount(0)
      expect(requests).toHaveLength(2)
      expect(requests[1]).toEqual(requests[0])
      expect(requests[1]!.idempotency_key).toMatch(/^[0-9a-f-]{36}$/i)
      await page.reload()
      const blank = await openNew(page)
      await expect(blank.locator('#transaction-remark')).toHaveValue('')
    } finally { await context.close() }
  })

  test(`browser restart retains failed attachment bytes at ${width}`, async ({ playwright, browserName }, info) => {
    const type = playwright[browserName]
    const directory = info.outputPath('attachment-browser-profile')
    const options = {
      headless: true, baseURL: process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:4173',
      viewport: { width, height: 900 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' as const,
    }
    let context = await type.launchPersistentContext(directory, options)
    try {
      let page = context.pages()[0] || await context.newPage()
      await setup(page, width, 'dark')
      await page.route('**/api/v1/transactions/transaction', route => route.fulfill({ json: { code: 0, data: detail } }))
      await page.route(url => url.pathname === '/api/v1/upload', route => route.fulfill({
        status: 503, json: { code: 50300, message: '模拟附件上传失败' },
      }))
      await page.goto('/#/transactions')
      let editor = await openEdit(page)
      await editor.locator('input[type="file"][aria-label="上传凭证附件"]').setInputFiles({
        name: 'restart.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-browser-restart-bytes'),
      })
      await expect(editor.getByRole('button', { name: '重试上传 restart.pdf', exact: true })).toBeVisible()
      await waitSaved(page)
      await context.close()
      context = await type.launchPersistentContext(directory, options)
      page = context.pages()[0] || await context.newPage()
      await setup(page, width, 'dark')
      await page.route('**/api/v1/transactions/transaction', route => route.fulfill({ json: { code: 0, data: detail } }))
      const uploads: Buffer[] = []
      await page.route(url => url.pathname === '/api/v1/upload', route => {
        expect(route.request().method()).toBe('POST')
        uploads.push(route.request().postDataBuffer()!)
        return route.fulfill({ json: { code: 0, data: { path: '928/transactions/transaction/restart.pdf' } } })
      })
      await page.goto('/#/transactions')
      editor = await resumeEdit(page)
      await editor.getByRole('button', { name: '重试上传 restart.pdf', exact: true }).click()
      await expect(editor.getByRole('button', { name: '下载附件 restart.pdf', exact: true })).toBeVisible()
      expect(uploads).toHaveLength(1)
      expect(await uploadBytes(page)).toEqual(['%PDF-browser-restart-bytes'])
    } finally { await context.close() }
  })
}
