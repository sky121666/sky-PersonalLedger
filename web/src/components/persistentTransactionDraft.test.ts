import { afterEach, describe, expect, it, vi } from 'vitest'
import { componentScript, deferred, flushWork } from '@/test/transactionComponent'
import { transactionDialogEnvironment } from '@/test/transactionDialog'
import { createDraftRepository } from '@/modules/transactions/drafts'

const dialogs: ReturnType<typeof componentScript>[] = []
afterEach(() => dialogs.splice(0).forEach(dialog => dialog.unmount()))
const detail = {
  id: 'A', type: 'expense', amount: 10, account_id: 'cash', category_id: 'food',
  transaction_date: '2026-11-03T12:00:00+08:00', remark: '原备注', tags: '[]',
  images: '["original.pdf"]', edit_version: 'original-version',
}

async function open(environment: ReturnType<typeof transactionDialogEnvironment>, editId: string | null = null,
  options: { userId?: number; detail?: (id: string) => Promise<unknown>; update?: () => Promise<unknown>; create?: () => Promise<unknown> } = {}) {
  const update = vi.fn(options.update || (async () => ({})))
  const create = vi.fn(options.create || (async () => ({})))
  const cleanup = vi.fn(async () => [])
  const dialog = componentScript('modules/transactions/TransactionDialog.vue', [
    'form', 'submit', 'draftIssue', 'retryDraft', 'persistDraftFiles', 'discardChanges', 'keepDraftAndClose', 'draftFiles', 'isValid',
    'close', 'discardOpen', 'reloadConflictedTransaction', 'editConflict', 'finishCreateConfirmation', 'pendingCreate', 'confirmationIssue',
  ], {
    ...environment.mocks,
    '@/modules/identity': { authApi: { getProfile: async () => ({ id: options.userId || 1 }) } },
    '@/modules/transactions/api': { transactionApi: { getById: options.detail || (async () => detail), create, update } },
    '@/modules/classification': {
      categoryApi: { getList: async () => [{ id: 'food', name: '餐饮', type: 'expense' }] },
      tagApi: { list: async () => [] },
    },
    '@/modules/accounts': { accountApi: { getList: async () => ({ list: [{ id: 'cash' }] }) } },
    '@/modules/family': { familyApi: { listMembers: async () => [] } },
    '@/composables/useToast': { toast: { error: vi.fn(), success: vi.fn() } },
    './attachmentCleanup': { deleteRemovedAttachments: cleanup },
  }, { visible: true, editId }, environment.globals)
  dialogs.push(dialog)
  await flushWork(64)
  return { ...dialog, update, create, cleanup }
}

describe('persistent transaction editor integration', () => {
  it('does not create a second request from a draft already consumed in another tab', async () => {
    const environment = transactionDialogEnvironment()
    const first = await open(environment)
    Object.assign(first.entry.form.value, { amount: '28.5', category_id: 'food', remark: '同一份草稿' })
    await flushWork(64)
    const stale = await open(environment)
    await first.entry.submit()
    expect(first.create).toHaveBeenCalledTimes(1)
    await stale.entry.submit()
    expect(stale.create).not.toHaveBeenCalled()
    expect(stale.entry.form.value.remark).toBe('同一份草稿')
  })

  it('never substitutes another tab request for the current edited content', async () => {
    const environment = transactionDialogEnvironment()
    const waiting = deferred()
    const first = await open(environment, null, { create: () => waiting.promise })
    Object.assign(first.entry.form.value, { amount: '28.5', category_id: 'food', remark: '发送中的原内容' })
    await flushWork(64)
    const second = await open(environment)
    const submitting = first.entry.submit()
    await flushWork(64)
    second.entry.form.value.remark = '另一处尚未提交的不同内容'
    await flushWork(64)
    await second.entry.submit()
    expect(second.create).not.toHaveBeenCalled()
    expect(second.entry.form.value.remark).toBe('另一处尚未提交的不同内容')
    waiting.resolve({})
    await submitting
  })

  it('persists the actual fields after an edit is changed back to its initial value', async () => {
    const environment = transactionDialogEnvironment()
    const first = await open(environment, 'A')
    first.entry.form.value.remark = '中间值'
    await flushWork(64)
    first.entry.form.value.remark = detail.remark
    await flushWork(64)
    first.unmount()
    const restored = await open(environment, 'A')
    expect(restored.entry.form.value.remark).toBe(detail.remark)
  })

  it('does not silently close the only copy of an attachment when storage fails', async () => {
    const environment = transactionDialogEnvironment()
    const first = await open(environment, 'A')
    environment.database.change = async () => { throw Error('quota exceeded') }
    const file = { id: 'file', name: 'proof.pdf', type: 'application/pdf', lastModified: 0,
      blob: new Blob(['proof']), path: '', status: 'pending' as const }
    await expect(first.entry.persistDraftFiles([file])).rejects.toThrow()
    first.entry.close()
    expect(first.entry.discardOpen.value).toBe(true)
    expect(first.emitted).not.toContainEqual(['update:visible', false])
    expect(first.entry.draftFiles.value).toHaveLength(1)
  })

  it.each([null, 'A'])('restores an unsent %s after component destruction', async editId => {
    const environment = transactionDialogEnvironment()
    const first = await open(environment, editId)
    first.entry.form.value.amount = 28.5 // Native numeric v-model produces a number.
    first.entry.form.value.remark = '恢复我的输入'
    await flushWork(64)
    expect(first.entry.draftIssue.value).toBe('')
    first.unmount()
    const restored = await open(environment, editId)
    expect(restored.entry.form.value.remark).toBe('恢复我的输入')
    expect(restored.entry.form.value.amount).toBe('28.5')
    expect(restored.create).not.toHaveBeenCalled()
    expect(restored.update).not.toHaveBeenCalled()
  })

  it('does not replace the old edit version when the server has changed', async () => {
    const environment = transactionDialogEnvironment()
    const first = await open(environment, 'A')
    first.entry.form.value.remark = '我的未保存备注'
    await flushWork(64)
    first.unmount()
    const restored = await open(environment, 'A', { detail: async () => ({ ...detail, edit_version: 'new-version', remark: '另一处的备注' }) })
    expect(restored.entry.form.value.remark).toBe('我的未保存备注')
    expect(restored.entry.isValid.value).toBe(false)
    await restored.entry.submit()
    expect(restored.update).not.toHaveBeenCalled()
    expect((await createDraftRepository(1, environment.database).read('A'))?.editVersion).toBe('original-version')
  })

  it('keeps the local draft when its server transaction is missing', async () => {
    const environment = transactionDialogEnvironment()
    const first = await open(environment, 'A')
    first.entry.form.value.remark = '即使交易不可用也保留'
    await flushWork(64)
    first.unmount()
    const restored = await open(environment, 'A', { detail: async () => { throw { status: 404 } } })
    expect(restored.entry.form.value.remark).toBe('即使交易不可用也保留')
    expect(restored.entry.isValid.value).toBe(false)
  })

  it('stops a late profile or draft read from entering the next user session', async () => {
    const environment = transactionDialogEnvironment()
    const originalRead = environment.database.read
    const blocked = deferred()
    environment.database.read = () => blocked.promise
    const dialog = await open(environment)
    environment.auth.sessionGeneration++
    blocked.resolve(undefined)
    await flushWork(64)
    dialog.entry.form.value.remark = '未确认身份不能持久化'
    await flushWork(64)
    expect(dialog.emitted).toContainEqual(['update:visible', false])
    environment.database.read = originalRead
    expect(await createDraftRepository(1, environment.database).list()).toEqual([])
  })

  it('explicit discard removes only that editor draft without deleting files', async () => {
    const environment = transactionDialogEnvironment()
    const first = await open(environment, 'A')
    first.entry.form.value.remark = '将放弃的修改'
    await flushWork(64)
    const other = await open(environment)
    other.entry.form.value.remark = '保留的新记账'
    await flushWork(64)
    await first.entry.discardChanges()
    const repository = createDraftRepository(1, environment.database)
    expect(await repository.read('A')).toBeNull()
    expect((await repository.read(null))?.form.remark).toBe('保留的新记账')
    expect(first.update).not.toHaveBeenCalled()
    expect(first.create).not.toHaveBeenCalled()
  })

  it('does not let a delayed conflict reload clear the next editor attachment', async () => {
    const environment = transactionDialogEnvironment()
    const options = { detail: async (id: string) => ({ ...detail, id }) }
    const savedB = await open(environment, 'B', options)
    await savedB.entry.persistDraftFiles([{
      id: 'B-file', name: 'B.pdf', type: 'application/pdf', lastModified: 0,
      blob: new Blob(['B attachment bytes']), path: '', status: 'failed',
    }])
    savedB.unmount()
    const editor = await open(environment, 'A', options)
    editor.entry.form.value.remark = 'A draft'
    await flushWork(64)
    editor.entry.editConflict.value = 'conflict'
    const entered = deferred<void>(), release = deferred<void>()
    const change = environment.database.change
    environment.database.change = async (key, update) => {
      if (key.endsWith('draft:edit:A')) { entered.resolve(); await release.promise }
      return change(key, update)
    }
    const reloading = editor.entry.reloadConflictedTransaction()
    await entered.promise
    editor.props.editId = 'B'
    await flushWork(64)
    expect(editor.entry.draftFiles.value).toHaveLength(1)
    release.resolve()
    await reloading
    expect(await editor.entry.draftFiles.value[0]?.blob.text()).toBe('B attachment bytes')
    await editor.entry.submit()
    expect(editor.update).not.toHaveBeenCalled()
  })

  it('allows a stale tab to discard its memory while preserving the newer shared draft', async () => {
    const environment = transactionDialogEnvironment()
    const first = await open(environment)
    const stale = await open(environment)
    first.entry.form.value.remark = 'newer shared draft'
    await flushWork(64)
    stale.entry.form.value.remark = 'stale local edit'
    await flushWork(64)
    expect(stale.entry.draftIssue.value).toContain('另一处编辑')
    stale.entry.close()
    await stale.entry.discardChanges()
    expect(stale.emitted).toContainEqual(['update:visible', false])
    expect((await createDraftRepository(1, environment.database).read(null))?.form.remark).toBe('newer shared draft')
    expect(stale.create).not.toHaveBeenCalled()
  })

  it('finishes a legacy confirmation without removing an independent draft or its files', async () => {
    const storage = new Map<string, string>()
    const environment = transactionDialogEnvironment(storage)
    const independent = await open(environment)
    Object.assign(independent.entry.form.value, { amount: '42', category_id: 'food', remark: 'independent draft' })
    await independent.entry.persistDraftFiles([{
      id: 'independent-file', name: 'independent.pdf', type: 'application/pdf', lastModified: 0,
      blob: new Blob(['independent attachment']), path: '', status: 'failed',
    }])
    independent.unmount()
    const key = '12345678-1234-1234-1234-123456789abc'
    storage.set('personal-ledger:transaction-write:v1:1', JSON.stringify({
      version: 1, userId: 1, key, attempt: 1,
      payload: { type: 'expense', amount: 10, account_id: 'cash', category_id: 'food',
        transaction_date: '2026-11-03T04:00:00Z', remark: 'legacy intent', idempotency_key: key },
    }))
    const editor = await open(environment, null, { create: async () => { throw { status: 409, code: 40903 } } })
    await editor.entry.submit()
    expect(editor.entry.confirmationIssue.value).toBeTruthy()
    await editor.entry.finishCreateConfirmation()
    const draft = await createDraftRepository(1, environment.database).read(null)
    expect(draft?.form.remark).toBe('independent draft')
    expect(await draft?.files[0]?.blob.text()).toBe('independent attachment')
    expect(editor.entry.form.value.remark).toBe('independent draft')
    expect(editor.entry.pendingCreate.value).toBeNull()
    expect(editor.entry.isValid.value).toBe(false)
  })

  it('does not begin attachment deletion if the user changes during durable cleanup', async () => {
    const environment = transactionDialogEnvironment()
    const editor = await open(environment, 'A')
    editor.entry.form.value.images = ''
    await flushWork(64)
    const entered = deferred<void>(), release = deferred<void>()
    const change = environment.database.change
    environment.database.change = async (key, update) => {
      if (key.endsWith('draft:edit:A')) { entered.resolve(); await release.promise }
      return change(key, update)
    }
    const saving = editor.entry.submit()
    await entered.promise
    environment.auth.sessionGeneration++
    release.resolve()
    await saving
    expect(editor.cleanup).not.toHaveBeenCalled()
    expect(editor.update).toHaveBeenCalledTimes(1)
  })
})
