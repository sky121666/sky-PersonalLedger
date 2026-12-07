import { afterEach, describe, expect, it, vi } from 'vitest'
import { componentScript, flushWork } from '@/test/transactionComponent'
import { transactionDialogEnvironment } from '@/test/transactionDialog'

const views: ReturnType<typeof componentScript>[] = []
afterEach(() => views.splice(0).forEach(view => view.unmount()))

function picker() {
  const environment = transactionDialogEnvironment()
  const view = componentScript('modules/transactions/TransactionDialog.vue', ['categories', 'form', 'filteredCategories'], {
    ...environment.mocks,
    '@/modules/identity': { authApi: {} },
    '@/modules/transactions/api': { transactionApi: {} },
    '@/modules/classification': { categoryApi: {}, tagApi: {} },
    '@/modules/accounts': { accountApi: {} },
    '@/modules/family': { familyApi: {} },
    './attachmentCleanup': { deleteRemovedAttachments: vi.fn() },
    '@/composables/useToast': { toast: { error: vi.fn() } },
  }, { visible: false }, environment.globals)
  views.push(view)
  return { ...view.entry, async setCategories(categories: unknown[]) {
    const query = view.queryClient.getQueryCache().findAll().find(query => query.queryKey[2] === 'categories' && query.queryKey[3] === 'list')
    expect(query).toBeDefined()
    view.queryClient.setQueryData(query!.queryKey, categories)
    await flushWork()
  } }
}

describe('transaction category choices preserve identity', () => {
  it('shows one primary choice per identical name without discarding source categories', async () => {
    const e = picker()
    await e.setCategories([
      { id: 'food', type: 'expense', name: '餐饮' },
      ...Array.from({ length: 23 }, (_, i) => ({ id: `interest-${i}`, type: 'expense', name: '利息' })),
      { id: 'travel', type: 'expense', name: '交通' },
      { id: 'income', type: 'income', name: '利息' },
    ])
    expect(e.filteredCategories.value.map((c: { id: string }) => c.id)).toEqual(['food', 'interest-0', 'travel'])
    expect(e.categories.value).toHaveLength(26)
    e.form.value.type = 'income'
    expect(e.filteredCategories.value.map((c: { id: string }) => c.id)).toEqual(['income'])
  })

  it('retains the selected historical category rather than silently rebinding it', async () => {
    const e = picker()
    await e.setCategories([
      { id: 'old-a', type: 'expense', name: '利息' },
      { id: 'old-b', type: 'expense', name: '利息' },
    ])
    e.form.value.category_id = 'old-b'
    expect(e.filteredCategories.value.map((c: { id: string }) => c.id)).toEqual(['old-b'])
    expect(e.form.value.category_id).toBe('old-b')
    e.form.value.type = 'transfer'
    expect(e.filteredCategories.value).toEqual([])
  })
})
