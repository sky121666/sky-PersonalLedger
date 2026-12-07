import { afterEach, describe, expect, it, vi } from 'vitest'
import { componentScript, deferred, flushWork } from '@/test/componentScript'
import { ledgerQueryKey } from '@/platform/query'
import { queryHarness } from '@/modules/accounts/__tests__/queryHarness'

const views: ReturnType<typeof componentScript>[] = []
afterEach(() => views.splice(0).forEach(view => view.unmount()))

function categoryView(remove: (id: string) => Promise<unknown>) {
  const query = queryHarness()
  const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
  const view = componentScript('modules/classification/pages/CategoryPage.vue', [
    'categories', 'loadCategories', 'confirmDelete', 'handleDelete', 'deletingId', 'deleting', 'showDeleteModal',
  ], {
    ...query.mocks,
    './categoryApi': { categoryApi: { getList: async () => [], delete: remove } },
    '@/composables/useToast': { toast },
  })
  views.push({ ...view, unmount: () => { view.unmount(); query.dispose() } })
  const seed = () => query.client.setQueryData(ledgerQueryKey(query.identity, 'categories', 'list', { type: 'expense' }),
    [{ id: 'old', name: '旧餐饮', type: 'expense' }])
  return { entry: view.entry, toast, seed }
}

describe('category retirement feedback', () => {
  it.each([
    ['disabled', '分类已停用，历史记录保留原分类'],
    ['deleted', '删除成功'],
  ])('reports %s and refreshes selectable categories', async (action, message) => {
    const { entry, toast, seed } = categoryView(async () => ({ action }))
    await flushWork()
    seed()
    entry.confirmDelete('old')
    await entry.handleDelete()
    await flushWork()
    expect(toast.success).toHaveBeenCalledWith(message)
    expect(entry.categories.value).toEqual([])
    expect(entry.showDeleteModal.value).toBe(false)
    expect(entry.deletingId.value).toBeNull()
  })

  it('retains the selected category and dialog when deletion fails', async () => {
    const { entry, toast } = categoryView(async () => { throw Error('服务暂时不可用') })
    entry.confirmDelete('old')
    await entry.handleDelete()
    expect(entry.showDeleteModal.value).toBe(true)
    expect(entry.deletingId.value).toBe('old')
    expect(entry.deleting.value).toBe(false)
    expect(toast.error).toHaveBeenCalledWith('服务暂时不可用')
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('uses neutral success feedback for a legacy server without a result action', async () => {
    const { entry, toast, seed } = categoryView(async () => undefined)
    await flushWork()
    seed()
    entry.confirmDelete('old')
    await entry.handleDelete()
    await flushWork()
    expect(toast.success).toHaveBeenCalledWith('分类已移出可选列表')
    expect(toast.error).not.toHaveBeenCalled()
    expect(entry.categories.value).toEqual([])
  })

  it('sends one removal request while the response is pending', async () => {
    const response = deferred()
    const remove = vi.fn(() => response.promise)
    const { entry } = categoryView(remove)
    entry.confirmDelete('old')
    const first = entry.handleDelete()
    await entry.handleDelete()
    expect(entry.deleting.value).toBe(true)
    expect(remove).toHaveBeenCalledExactlyOnceWith('old')
    response.resolve({ action: 'disabled' })
    await first
    expect(entry.deleting.value).toBe(false)
  })
})
