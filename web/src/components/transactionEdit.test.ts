import { afterEach, describe, expect, it, vi } from 'vitest'
import { componentScript, deferred, flushWork } from '@/test/transactionComponent'
import { transactionDialogEnvironment } from '@/test/transactionDialog'

const dialogs: ReturnType<typeof componentScript>[] = []
afterEach(() => dialogs.splice(0).forEach(d => d.unmount()))

async function open(update: ReturnType<typeof vi.fn>, revision: string | null = 'read-version-A') {
  const environment = transactionDialogEnvironment()
  const getById = vi.fn(async () => ({ id: 'A', type: 'expense', amount: 10, account_id: 'cash', category_id: 'food', transaction_date: '2026-10-31T10:00:00+08:00', remark: 'original', images: '["original.png"]', tags: '[]', edit_version: revision }))
  const cleanup = vi.fn(async () => [])
  const toast = { error: vi.fn(), success: vi.fn() }
  const dialog = componentScript('modules/transactions/TransactionDialog.vue', ['form', 'submit', 'isValid', 'reloadConflictedTransaction', 'editConflict', 'draftIssue'], {
    ...environment.mocks,
    '@/modules/identity': { authApi: { getProfile: async () => ({ id: 1 }) } },
    '@/modules/transactions/api': { transactionApi: { getById, update } },
    '@/modules/classification': {
      categoryApi: { getList: async () => [{ id: 'food', type: 'expense' }] },
      tagApi: { list: async () => [] },
    },
    '@/modules/accounts': { accountApi: { getList: async () => ({ list: [{ id: 'cash' }] }) } },
    '@/modules/family': { familyApi: { listMembers: async () => [] } },
    '@/composables/useToast': { toast },
    './attachmentCleanup': { deleteRemovedAttachments: cleanup },
  }, { visible: true, editId: 'A' }, environment.globals)
  dialogs.push(dialog)
  await flushWork(64)
  return { ...dialog, getById, cleanup, toast }
}

describe('transaction edit revision contract', () => {
  it.each(['', '   ', null])('refuses a detail response without a usable revision (%s)', async revision => {
    const update = vi.fn(async () => ({}))
    const d = await open(update, revision)
    Object.assign(d.entry.form.value, { amount: '10', account_id: 'cash', category_id: 'food' })
    await d.entry.submit()
    expect(update).not.toHaveBeenCalled()
    expect(d.entry.isValid.value).toBe(false)
  })
  it('sends the version read with the draft', async () => {
    const update = vi.fn(async () => ({}))
    const d = await open(update)
    d.entry.form.value.remark = 'my note'
    await flushWork(64)
    expect(d.entry.draftIssue.value).toBe('')
    await d.entry.submit()
    expect(update).toHaveBeenCalledWith('A', expect.objectContaining({ expected_revision: 'read-version-A', remark: 'my note' }), expect.objectContaining({ _sessionGeneration: 0 }))
  })

  it.each([409, 428])('preserves the draft and stops resubmission after HTTP %s', async status => {
    const update = vi.fn().mockRejectedValue({ status, code: status === 409 ? 40914 : 42801, message: 'changed' })
    const d = await open(update)
    d.entry.form.value.remark = 'unsaved note'
    d.entry.form.value.images = '["draft.png"]'
    await d.entry.submit()
    expect(d.entry.form.value.remark).toBe('unsaved note')
    expect(d.entry.form.value.images).toBe('["draft.png"]')
    expect(d.cleanup).not.toHaveBeenCalled()
    expect(d.emitted).toEqual([])
    expect(d.getById).toHaveBeenCalledTimes(1)
    expect(d.entry.isValid.value).toBe(false)
    await d.entry.submit()
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('replaces the draft only on explicit reload, then submits the newly read version', async () => {
    const update = vi.fn().mockRejectedValueOnce({ status: 409 }).mockResolvedValue({})
    const d = await open(update)
    d.entry.form.value.remark = 'unsaved'
    await d.entry.submit()
    d.getById.mockResolvedValueOnce({ id: 'A', type: 'expense', amount: 35, account_id: 'cash', category_id: 'food', transaction_date: '2026-10-31T10:00:00+08:00', remark: 'latest', images: '["latest.png"]', tags: '[]', edit_version: 'read-version-B' })
    await d.entry.reloadConflictedTransaction()
    expect(d.entry.form.value.amount).toBe('35')
    expect(d.entry.form.value.remark).toBe('latest')
    expect(d.entry.editConflict.value).toBe('')
    expect(d.cleanup).not.toHaveBeenCalled()
    await d.entry.submit()
    expect(update).toHaveBeenLastCalledWith('A', expect.objectContaining({ amount: 35, expected_revision: 'read-version-B' }), expect.objectContaining({ _sessionGeneration: 0 }))
    expect(d.cleanup).toHaveBeenCalledWith('["latest.png"]', '["latest.png"]', expect.any(Function), expect.objectContaining({ _sessionGeneration: 0 }))
  })

  it('keeps the draft and save block if explicit reload fails', async () => {
    const d = await open(vi.fn().mockRejectedValue({ status: 409 }))
    d.entry.form.value.remark = 'unsaved'
    await d.entry.submit()
    d.getById.mockRejectedValueOnce(Error('offline'))
    await d.entry.reloadConflictedTransaction()
    expect(d.entry.form.value.remark).toBe('unsaved')
    expect(d.entry.isValid.value).toBe(false)
    expect(d.cleanup).not.toHaveBeenCalled()
  })

  it('does not apply a delayed reload to a different transaction', async () => {
    const update = vi.fn().mockRejectedValueOnce({ status: 409 }).mockResolvedValue({})
    const d = await open(update)
    await d.entry.submit()
    const reload = deferred()
    d.getById.mockImplementationOnce(() => reload.promise)
    const reloading = d.entry.reloadConflictedTransaction()
    d.props.editId = 'B'
    d.getById.mockResolvedValueOnce({ id: 'B', type: 'expense', amount: 50, account_id: 'cash', category_id: 'food', transaction_date: '2026-10-31T10:00:00+08:00', remark: 'B draft', images: '', tags: '[]', edit_version: 'B-version' })
    await flushWork(64)
    reload.resolve({ id: 'A', amount: 99, remark: 'late A', edit_version: 'A-late' })
    await reloading
    expect(d.entry.form.value.remark).toBe('B draft')
    await d.entry.submit()
    expect(update).toHaveBeenLastCalledWith('B', expect.objectContaining({ expected_revision: 'B-version', amount: 50 }), expect.objectContaining({ _sessionGeneration: 0 }))
  })
})
