import { afterEach, describe, expect, it, vi } from 'vitest'
import { componentScript, deferred, flushWork } from '@/test/transactionComponent'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'

const views: ReturnType<typeof componentScript>[] = []
afterEach(() => views.splice(0).forEach(view => view.unmount()))

function deletionView() {
  const detail = {
    id: 'tx-1', amount: 10, type: 'expense', account_id: 'cash', account: { name: '现金' },
    transaction_date: '2026-11-03T00:00:00Z', remark: '午餐', images: '', tags: '', source: 'manual',
    edit_version: 'confirmed-10',
  }
  const api = {
    getList: vi.fn().mockResolvedValue({ list: [detail], total: 1 }),
    getById: vi.fn().mockResolvedValue(detail),
    delete: vi.fn().mockResolvedValue(undefined),
    batchDelete: vi.fn().mockResolvedValue(undefined),
  }
  const view = componentScript('modules/transactions/TransactionsPage.vue', [
    'confirmDelete', 'handleDelete', 'showDeleteModal', 'deletingId', 'deleting', 'transactions',
    'deleteSnapshots', 'canDelete', 'deleteError', 'refreshDeleteConfirmation', 'closeDelete',
  ], {
    '@/modules/transactions/api': { transactionApi: api },
    '@/modules/transactions/useTransactionFilterOptions': {
      useTransactionFilterOptions: () => ({ state: {}, description: '', load: async () => {} }),
    },
    '@/composables/useToast': { toast: { success: vi.fn(), error: vi.fn() } },
    '@/utils/tokenRefreshPolicy': { SessionUnavailableError },
  })
  views.push(view)
  return { entry: view.entry, api, detail }
}

describe('transaction delete confirmation', () => {
  it('sends the version read before confirmation without fetching a newer one at submit', async () => {
    const { entry, api, detail } = deletionView()
    await flushWork()
    await entry.confirmDelete('tx-1')
    api.getById.mockResolvedValue({ ...detail, amount: 100, edit_version: 'changed-100' })
    await entry.handleDelete()
    expect(api.getById).toHaveBeenCalledExactlyOnceWith('tx-1', expect.objectContaining({ _sessionGeneration: 0, signal: expect.any(AbortSignal) }))
    expect(api.delete).toHaveBeenCalledExactlyOnceWith('tx-1', 'confirmed-10', expect.objectContaining({ _sessionGeneration: 0 }))
    expect(entry.showDeleteModal.value).toBe(false)
  })

  it('retains the target after a conflict and requires explicit refresh before another attempt', async () => {
    const { entry, api } = deletionView()
    const conflict = Object.assign(new Error('交易已变化，本次未删除'), { code: 40914, status: 409 })
    api.delete.mockRejectedValue(conflict)
    await entry.confirmDelete('tx-1')
    await entry.handleDelete()
    await entry.handleDelete()
    expect(entry.showDeleteModal.value).toBe(true)
    expect(entry.deletingId.value).toBe('tx-1')
    expect(api.getById).toHaveBeenCalledTimes(1)
    expect(api.delete).toHaveBeenCalledTimes(1)
  })

  it.each([404, 409])('keeps the reviewed version retryable after session renewal HTTP %s', async status => {
    const { entry, api, detail } = deletionView()
    const failure = new SessionUnavailableError(status)
    api.delete.mockRejectedValueOnce(failure)
    await entry.confirmDelete('tx-1')
    await entry.handleDelete()

    expect(entry.showDeleteModal.value).toBe(true)
    expect(entry.deletingId.value).toBe('tx-1')
    expect(entry.deleteSnapshots.value).toEqual([detail])
    expect(entry.deleteError.value).toBe(failure.message)
    expect(entry.canDelete.value).toBe(true)
    expect(api.delete).toHaveBeenCalledTimes(1)

    await entry.handleDelete()
    expect(api.getById).toHaveBeenCalledTimes(1)
    expect(api.delete).toHaveBeenCalledTimes(2)
    expect(api.delete.mock.calls[1]).toEqual(api.delete.mock.calls[0])
    expect(entry.showDeleteModal.value).toBe(false)
  })

  it('still requires a new review when the transaction delete itself returns 404', async () => {
    const { entry, api, detail } = deletionView()
    api.delete.mockRejectedValueOnce(Object.assign(new Error('交易已删除'), { status: 404 }))
    await entry.confirmDelete('tx-1')
    await entry.handleDelete()

    expect(entry.canDelete.value).toBe(false)
    expect(entry.deleteError.value).toContain('刷新并核对')
    expect(entry.deleteSnapshots.value).toEqual([detail])
    expect(entry.deletingId.value).toBe('tx-1')
    await entry.handleDelete()
    expect(api.delete).toHaveBeenCalledTimes(1)
  })

  it('blocks deletion until the complete review snapshot is loaded', async () => {
    const { entry, api, detail } = deletionView()
    const read = deferred<typeof detail>()
    api.getById.mockReturnValue(read.promise)
    const preparing = entry.confirmDelete('tx-1')
    expect(entry.showDeleteModal.value).toBe(true)
    expect(entry.canDelete.value).toBe(false)
    await entry.handleDelete()
    entry.closeDelete()
    expect(api.delete).not.toHaveBeenCalled()
    expect(entry.showDeleteModal.value).toBe(true)
    read.resolve(detail)
    await preparing
    expect(entry.deleteSnapshots.value[0].amount).toBe(10)
    expect(entry.canDelete.value).toBe(true)
  })

  it('retains the target on conflict and previews its new amount before a new confirmation', async () => {
    const { entry, api, detail } = deletionView()
    let changed = false
    api.getById.mockImplementation(async id => ({
      ...detail, id, amount: changed ? 100 : 10, edit_version: `${id}-${changed ? 'new' : 'old'}`,
    }))
    await entry.confirmDelete('tx-1')
    api.delete.mockRejectedValueOnce(Object.assign(new Error('交易已变化，本次未删除'), { code: 40914 }))
    await entry.handleDelete()
    expect(entry.deletingId.value).toBe('tx-1')
    expect(entry.showDeleteModal.value).toBe(true)
    expect(entry.deleteError.value).toContain('重新确认')
    expect(entry.canDelete.value).toBe(false)
    await entry.handleDelete()
    expect(api.delete).toHaveBeenCalledExactlyOnceWith('tx-1', 'tx-1-old', expect.objectContaining({ _sessionGeneration: 0 }))

    changed = true
    await entry.refreshDeleteConfirmation()
    expect(api.delete).toHaveBeenCalledTimes(1)
    expect(entry.deleteSnapshots.value[0].amount).toBe(100)
    await entry.handleDelete()
    expect(api.delete).toHaveBeenLastCalledWith('tx-1', 'tx-1-new', expect.objectContaining({ _sessionGeneration: 0 }))
    expect(entry.deletingId.value).toBeNull()
    expect(entry.showDeleteModal.value).toBe(false)
  })

  it('never deletes when the confirmation read fails', async () => {
    const { entry, api } = deletionView()
    api.getById.mockRejectedValue(new Error('交易详情读取失败'))
    await entry.confirmDelete('tx-1')
    await entry.handleDelete()
    expect(api.batchDelete).not.toHaveBeenCalled()
    expect(api.delete).not.toHaveBeenCalled()
    expect(entry.deletingId.value).toBe('tx-1')
    expect(entry.deleteSnapshots.value).toEqual([])
    expect(entry.deleteError.value).toContain('读取失败')
  })

  it('requires a version from the review read even with an older server', async () => {
    const { entry, api, detail } = deletionView()
    api.getById.mockResolvedValue({ ...detail, edit_version: '' })
    await entry.confirmDelete('tx-1')
    await entry.handleDelete()
    expect(entry.canDelete.value).toBe(false)
    expect(entry.deleteError.value).toContain('升级')
    expect(api.delete).not.toHaveBeenCalled()
  })
})
