import { afterEach, describe, expect, it, vi } from 'vitest'
import { componentScript, flushWork } from '@/test/transactionComponent'
import { transactionDialogEnvironment } from '@/test/transactionDialog'

const dialogs: ReturnType<typeof componentScript>[] = []
afterEach(() => dialogs.splice(0).forEach(dialog => dialog.unmount()))

async function open(editId: string | null = null) {
  const environment = transactionDialogEnvironment()
  const create = vi.fn(async () => ({ id: 'saved' }))
  const update = vi.fn(async () => ({}))
  const dialog = componentScript('modules/transactions/TransactionDialog.vue',
    ['form', 'close', 'discardChanges', 'submit', 'loading', 'attachmentsUploading'], {
      ...environment.mocks,
      '@/modules/identity': { authApi: { getProfile: async () => ({ id: 928 }) } },
      '@/modules/transactions/api': { transactionApi: { create, update, getById: async () => ({
        id: 'original', type: 'expense', amount: 10, account_id: 'cash', category_id: 'food',
        transaction_date: '2026-11-02T12:00:00+08:00', remark: '原备注', tags: '[]',
        images: '["original.pdf"]', edit_version: 'original-version',
      }) } },
      '@/modules/classification': {
        categoryApi: { getList: async () => [{ id: 'food', type: 'expense' }] },
        tagApi: { list: async () => [] },
      },
      '@/modules/accounts': { accountApi: { getList: async () => ({ list: [{ id: 'cash' }] }) } },
      '@/modules/family': { familyApi: { listMembers: async () => [] } },
      '@/composables/useToast': { toast: { error: vi.fn(), success: vi.fn() } },
      './attachmentCleanup': { deleteRemovedAttachments: vi.fn(async () => []) },
    }, { visible: true, editId }, environment.globals)
  dialogs.push(dialog)
  await flushWork(64)
  return { ...dialog, create, update }
}

describe('transaction draft close protection', () => {
  it.each([null, 'original'])('closes untouched %s after defaults and detail hydration', async editId => {
    const dialog = await open(editId)
    dialog.entry.close()
    expect(dialog.emitted).toEqual([['update:visible', false]])
  })

  it.each([null, 'original'])('keeps an edited %s open until the user decides to discard', async editId => {
    const dialog = await open(editId)
    dialog.entry.form.value.remark = '不能丢的输入'
    dialog.entry.close()
    expect(dialog.emitted).toEqual([])
    expect(dialog.entry.form.value.remark).toBe('不能丢的输入')
    expect(dialog.create).not.toHaveBeenCalled()
    expect(dialog.update).not.toHaveBeenCalled()
  })

  it('treats attachment and tag changes as unsaved work', async () => {
    const dialog = await open('original')
    dialog.entry.form.value.images = '[]'
    dialog.entry.form.value.tag_names.push('待报销')
    dialog.entry.close()
    expect(dialog.emitted).toEqual([])
  })

  it.each(['loading', 'attachmentsUploading'])('does not close while %s is active', async busy => {
    const dialog = await open()
    dialog.entry[busy].value = true
    dialog.entry.close()
    expect(dialog.emitted).toEqual([])
  })

  it('does not close a different editor opened while discard is finishing', async () => {
    const dialog = await open()
    dialog.entry.form.value.remark = '原草稿'
    dialog.entry.close()
    const discard = dialog.entry.discardChanges()
    dialog.props.editId = 'original'
    await discard
    await flushWork(64)
    expect(dialog.emitted).toEqual([])
    expect(dialog.entry.form.value.remark).toBe('原备注')
  })

  it('closes a successfully saved edit without asking to discard it', async () => {
    const dialog = await open('original')
    dialog.entry.form.value.remark = '已确认更正'
    await dialog.entry.submit()
    expect(dialog.update).toHaveBeenCalledWith('original', expect.objectContaining({
      remark: '已确认更正', expected_revision: 'original-version',
    }), expect.objectContaining({ _sessionGeneration: 0 }))
    expect(dialog.emitted).toEqual([['success'], ['update:visible', false]])
  })
})
