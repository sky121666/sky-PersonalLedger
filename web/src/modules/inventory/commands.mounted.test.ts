// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, reactive } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { bindSessionPort } from '@/platform/session/port'
import { createLedgerQueryClient, currentQueryIdentity } from '@/platform/query'
import { profileApi } from '@/modules/identity'
import { deferred } from '@/test/componentScript'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import { inventoryApi, type Inventory } from './api'
import { useInventoryCommands } from './commands'
import { inventoryQueries } from './queries'
import { clearPending, readPending, writePending, type PendingInventory } from './pending'
import InventoryPage from './pages/InventoryPage.vue'

const session = reactive({ userId: 7, sessionGeneration: 2 })
const disposals: (() => void)[] = []
const dialog = defineComponent({
  setup(_, { slots }) {
    return () => h('section', { role: 'dialog' }, [slots.default?.(), slots.footer?.()])
  },
})

function snapshot(version: number): Inventory {
  return {
    categories: [{
      id: 'category-fixture', name: `分类 v${version}`, parent_id: null, kind: 'food',
      appearance: null, sort_order: 0, archived: false, version,
    }],
    items: [{
      id: 'item-fixture', name: `物品 v${version}`, spec: '', category_id: 'category-fixture',
      appearance: null, archived: false, version, barcode: '', need_restock: false, created_at: '2026-11-04', updated_at: '2026-11-04',
      batches: [{
        id: 'batch-fixture', item_id: 'item-fixture', location: `位置 v${version}`,
        status: 'have', expires_on: '', quantity: null, unit: '', opened_on: '', confirmed_on: '2026-11-04', version,
      }],
    }],
  }
}

beforeEach(() => {
  session.userId = 7
  session.sessionGeneration = 2
  sessionStorage.clear()
  bindSessionPort({
    accessToken: 'fixture', get userId() { return session.userId },
    get sessionGeneration() { return session.sessionGeneration },
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
  vi.spyOn(profileApi, 'get').mockResolvedValue({
    id: 7, username: 'fixture', nickname: '', email: '', avatar: '', bio: '', created_at: '2026-11-04',
  })
  vi.spyOn(inventoryApi, 'list').mockResolvedValue(snapshot(1))
})

afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  sessionStorage.clear()
  vi.restoreAllMocks()
})

async function host(path = '/inventory') {
  const client = createLedgerQueryClient()
  const queryKey = inventoryQueries.current(currentQueryIdentity()).queryKey
  let commands!: ReturnType<typeof useInventoryCommands>
  const probe = defineComponent({
    setup() {
      commands = useInventoryCommands()
      return () => null
    },
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/inventory', component: InventoryPage }],
  })
  await router.push(path)
  const wrapper = mount(defineComponent({
    setup: () => () => h('main', [h(RouterView), h(probe)]),
  }), {
    global: { plugins: [router, [VueQueryPlugin, { queryClient: client }]], stubs: { AppDialog: dialog } },
  })
  disposals.push(() => { wrapper.unmount(); client.clear(); client.unmount() })
  await flushPromises()
  return { client, queryKey, wrapper, commands, current: () => client.getQueryData<Inventory>(queryKey)! }
}

function button(wrapper: VueWrapper, text: string) {
  const found = wrapper.findAll('button').find(candidate => candidate.text() === text)
  if (!found) throw Error(`未找到按钮 ${text}`)
  return found
}

it.each(['item', 'batch', 'category'] as const)('实际页面保存 %s 后保留失效回读 v3，不用写响应 v2 覆盖', async kind => {
  const view = await host(kind === 'category' ? '/inventory?view=categories' : '/inventory')
  const written = snapshot(2)
  vi.spyOn(inventoryApi, 'update').mockResolvedValue(written.items[0]!)
  vi.spyOn(inventoryApi, 'updateBatch').mockResolvedValue(written.items[0]!)
  vi.spyOn(inventoryApi, 'updateCategory').mockResolvedValue(written.categories[0]!)
  vi.mocked(inventoryApi.list).mockResolvedValue(snapshot(3))
  if (kind === 'category') {
    await view.wrapper.get('[aria-label="编辑分类 分类 v1"]').trigger('click')
  } else {
    await view.wrapper.get('[aria-label="查看 物品 v1"]').trigger('click')
    if (kind === 'item') await button(view.wrapper, '编辑物品').trigger('click')
    else await view.wrapper.get('[aria-label^="更新库存 "]').trigger('click')
  }
  await view.wrapper.get('#inventory-editor input').setValue('本次编辑')
  await view.wrapper.get('#inventory-editor').trigger('submit')
  await flushPromises()
  if (kind === 'category') {
    expect(view.current().categories[0]).toMatchObject({ name: '分类 v3', version: 3 })
    expect(view.wrapper.find('[aria-label="编辑分类 分类 v3"]').exists()).toBe(true)
  } else {
    expect(view.current().items[0]).toMatchObject({
      name: '物品 v3', version: 3, batches: [{ location: '位置 v3', version: 3 }],
    })
    expect(view.wrapper.get('[aria-label="查看 物品 v3"]').text()).toContain('位置 v3')
  }
  expect(view.wrapper.find('#inventory-editor').exists()).toBe(false)
})

it('初始化页面不把失效回读后的分类 v3 覆盖成初始化响应 v2', async () => {
  vi.mocked(inventoryApi.list).mockResolvedValue({ items: [], categories: [] })
  const view = await host()
  vi.spyOn(inventoryApi, 'initialize').mockResolvedValue(snapshot(2))
  vi.mocked(inventoryApi.list).mockResolvedValue(snapshot(3))
  await button(view.wrapper, '启用物品管理').trigger('click')
  await flushPromises()
  expect(view.current().categories[0]).toMatchObject({ name: '分类 v3', version: 3 })
  expect(view.wrapper.find('[aria-label="查看 物品 v3"]').exists()).toBe(true)
})

it('分类保存的后台回读保留父分类展开状态和原编辑入口', async () => {
  const initial = snapshot(1)
  const child: Inventory['categories'][number] = {
    ...initial.categories[0]!, id: 'child-fixture', name: '蔬菜', parent_id: 'category-fixture',
  }
  initial.categories.push(child)
  vi.mocked(inventoryApi.list).mockResolvedValue(initial)
  const view = await host('/inventory?view=categories')
  await view.wrapper.get('[aria-label="展开分类 分类 v1"]').trigger('click')
  const original = view.wrapper.get('[aria-label="编辑分类 蔬菜"]').element
  const saved = { ...child, name: '新鲜蔬菜', version: 2 }
  const read = deferred<Inventory>()
  vi.spyOn(inventoryApi, 'updateCategory').mockResolvedValue(saved)
  vi.mocked(inventoryApi.list).mockReturnValue(read.promise)
  const saving = view.commands.updateCategory(child.id, { name: saved.name, kind: 'food', version: 1 })
  await flushPromises()
  const expanded = view.wrapper.find('[aria-label="收起分类 分类 v1"]')
  expect(expanded.exists()).toBe(true)
  expect(expanded.attributes('aria-expanded')).toBe('true')
  expect(view.wrapper.get('[aria-label="编辑分类 新鲜蔬菜"]').element).toBe(original)
  read.resolve({ ...initial, categories: [initial.categories[0]!, saved] })
  await saving
  await flushPromises()
  expect(view.wrapper.get('[aria-label="收起分类 分类 v1"]').attributes('aria-expanded')).toBe('true')
  expect(view.wrapper.get('[aria-label="编辑分类 新鲜蔬菜"]').element).toBe(original)
})

it.each([false, true])('后台刷新禁止物品归档，已打开确认窗口=%s', async confirmationOpen => {
  const view = await host()
  const update = vi.spyOn(inventoryApi, 'update').mockResolvedValue(snapshot(2).items[0]!)
  if (confirmationOpen) {
    await view.wrapper.get('[aria-label="查看 物品 v1"]').trigger('click')
    await button(view.wrapper, '归档物品').trigger('click')
  }
  const read = deferred<Inventory>()
  vi.mocked(inventoryApi.list).mockReturnValue(read.promise)
  const reloading = view.client.invalidateQueries({ queryKey: view.queryKey })
  await flushPromises()
  if (!confirmationOpen) await view.wrapper.get('[aria-label="查看 物品 v1"]').trigger('click')
  const action = button(view.wrapper, confirmationOpen ? '确认归档' : '归档物品')
  expect(action.attributes('disabled')).toBeDefined()
  await action.trigger('click')
  expect(update).not.toHaveBeenCalled()
  read.resolve(snapshot(1))
  await reloading
  await flushPromises()
  expect(button(view.wrapper, confirmationOpen ? '确认归档' : '归档物品').attributes('disabled')).toBeUndefined()
})

it('回读前提交已确认写入，回读失败仍在实际页面展示确认结果', async () => {
  const view = await host()
  const read = deferred<Inventory>()
  vi.mocked(inventoryApi.list).mockReturnValue(read.promise)
  vi.spyOn(inventoryApi, 'update').mockResolvedValue(snapshot(2).items[0]!)
  const saving = view.commands.update('item-fixture', { name: '本次编辑', version: 1 })
  await flushPromises()
  expect(view.current().items[0]).toMatchObject({ name: '物品 v2', version: 2 })
  read.reject(Error('fixture 回读失败'))
  await saving
  await flushPromises()
  expect(view.current().items[0]).toMatchObject({ name: '物品 v2', version: 2 })
  expect(view.wrapper.find('[aria-label="查看 物品 v2"]').exists()).toBe(true)
  expect(view.wrapper.text()).toContain('fixture 回读失败')
})

it('迟到写响应不降低缓存中的物品、分类或独立批次版本', async () => {
  const view = await host()
  const itemWrite = deferred<Inventory['items'][number]>()
  const categoryWrite = deferred<Inventory['categories'][number]>()
  vi.spyOn(inventoryApi, 'update').mockReturnValue(itemWrite.promise)
  vi.spyOn(inventoryApi, 'updateCategory').mockReturnValue(categoryWrite.promise)
  vi.mocked(inventoryApi.list).mockRejectedValue(Error('fixture 回读失败'))
  const savingItem = view.commands.update('item-fixture', { name: '旧物品响应', version: 1 })
  const savingCategory = view.commands.updateCategory('category-fixture', { name: '旧分类响应', kind: 'food', version: 1 })
  const newer = snapshot(4)
  newer.items[0]!.batches[0]!.version = 6
  newer.items[0]!.batches[0]!.location = '新批次 v6'
  view.client.setQueryData(view.queryKey, newer)
  itemWrite.resolve(snapshot(2).items[0]!)
  categoryWrite.resolve(snapshot(2).categories[0]!)
  await Promise.all([savingItem, savingCategory])
  await flushPromises()
  expect(view.current().categories[0]).toMatchObject({ name: '分类 v4', version: 4 })
  expect(view.current().items[0]).toMatchObject({
    name: '物品 v4', version: 4, batches: [{ location: '新批次 v6', version: 6 }],
  })
  const latestItem = snapshot(5).items[0]!
  vi.mocked(inventoryApi.update).mockResolvedValue(latestItem)
  await view.commands.update('item-fixture', { name: '新物品响应', version: 4 })
  await flushPromises()
  expect(view.current().items[0]).toMatchObject({
    name: '物品 v5', version: 5, batches: [{ location: '新批次 v6', version: 6 }],
  })
  expect(view.wrapper.get('[aria-label="查看 物品 v5"]').text()).toContain('新批次 v6')
})

it('回读中已有实体的较低版本不覆盖缓存，缺失的分类仍按服务端删除', async () => {
  const view = await host()
  const newer = snapshot(4)
  newer.items[0]!.batches[0]!.version = 6
  newer.items[0]!.batches[0]!.location = '新批次 v6'
  view.client.setQueryData(view.queryKey, newer)
  vi.spyOn(inventoryApi, 'update').mockResolvedValue(snapshot(2).items[0]!)
  const read = snapshot(3)
  read.categories = []
  vi.mocked(inventoryApi.list).mockResolvedValue(read)
  await view.commands.update('item-fixture', { name: '旧响应', version: 1 })
  await flushPromises()
  expect(view.current().items[0]).toMatchObject({
    name: '物品 v4', version: 4, batches: [{ location: '新批次 v6', version: 6 }],
  })
  expect(view.current().categories).toEqual([])
})

it('分类删除的续期 404 不清除分类，也不提示业务删除成功', async () => {
  const initial = snapshot(1)
  initial.items = []
  vi.mocked(inventoryApi.list).mockResolvedValue(initial)
  const view = await host('/inventory?view=categories')
  vi.spyOn(inventoryApi, 'deleteCategory').mockRejectedValue(new SessionUnavailableError(404))
  const page = view.wrapper.findComponent(InventoryPage)
  page.findComponent({ name: 'InventoryCategoryManager' }).vm.$emit('action', 'delete', snapshot(1).categories[0]!)
  await flushPromises()
  await button(view.wrapper, '确认删除').trigger('click')
  await flushPromises()
  expect(view.current().categories[0]).toMatchObject({ id: 'category-fixture', version: 1 })
  expect(view.wrapper.text()).toContain('登录续期暂时不可用')
  expect(view.wrapper.text()).not.toContain('已删除')
})

it('会话代际变化后迟到的成功响应不写入旧缓存或新 owner 缓存', async () => {
  const view = await host()
  const write = deferred<Inventory['items'][number]>()
  vi.spyOn(inventoryApi, 'update').mockReturnValue(write.promise)
  const saving = view.commands.update('item-fixture', { name: '旧会话写入', version: 1 })
  session.sessionGeneration++
  await flushPromises()
  write.resolve(snapshot(2).items[0]!)
  await expect(saving).rejects.toThrow('会话已变化')
  expect(view.current().items[0]).toMatchObject({ name: '物品 v1', version: 1 })
  const nextKey = inventoryQueries.current(currentQueryIdentity()).queryKey
  expect(view.client.getQueryData<Inventory>(nextKey)?.items[0]).toMatchObject({ name: '物品 v1', version: 1 })
})

it.each(['item', 'batch', 'category'] as const)('实际页面新建 %s 后只观察缓存，不回写旧的创建响应', async kind => {
  const view = await host(kind === 'category' ? '/inventory?view=categories' : '/inventory')
  vi.spyOn(inventoryApi, 'create').mockResolvedValue(snapshot(2).items[0]!)
  vi.spyOn(inventoryApi, 'addBatch').mockResolvedValue(snapshot(2).items[0]!)
  vi.spyOn(inventoryApi, 'createCategory').mockResolvedValue(snapshot(2).categories[0]!)
  vi.mocked(inventoryApi.list).mockResolvedValue(snapshot(3))
  if (kind === 'batch') {
    await view.wrapper.get('[aria-label="查看 物品 v1"]').trigger('click')
    await button(view.wrapper, '补一批').trigger('click')
  } else {
    await view.wrapper.get(`[aria-label="${kind === 'item' ? '添加物品' : '添加分类'}"]`).trigger('click')
  }
  await view.wrapper.get('#inventory-editor input').setValue('新建 fixture')
  await view.wrapper.get('#inventory-editor').trigger('submit')
  await flushPromises()
  expect(view.current().categories[0]).toMatchObject({ name: '分类 v3', version: 3 })
  expect(view.current().items[0]).toMatchObject({
    name: '物品 v3', version: 3, batches: [{ location: '位置 v3', version: 3 }],
  })
  expect(view.wrapper.find('#inventory-editor').exists()).toBe(false)
  expect(view.wrapper.text()).not.toContain('保存结果待确认')
  if (kind === 'category') expect(view.wrapper.find('[aria-label="编辑分类 分类 v3"]').exists()).toBe(true)
  else expect(view.wrapper.find('[aria-label="查看 物品 v3"]').exists()).toBe(true)
})

it('确认分类删除在回读失败时仍生效，迟到删除不清除更高版本分类', async () => {
  const initial = snapshot(1)
  initial.items = []
  vi.mocked(inventoryApi.list).mockResolvedValue(initial)
  const view = await host('/inventory?view=categories')
  const deletion = deferred<void>()
  vi.spyOn(inventoryApi, 'deleteCategory').mockReturnValue(deletion.promise)
  vi.mocked(inventoryApi.list).mockRejectedValue(Error('fixture 回读失败'))
  const saving = view.commands.deleteCategory('category-fixture', 1)
  view.client.setQueryData(view.queryKey, { categories: snapshot(4).categories, items: [] })
  deletion.resolve()
  await saving
  expect(view.current().categories[0]).toMatchObject({ name: '分类 v4', version: 4 })
  vi.mocked(inventoryApi.deleteCategory).mockResolvedValue(undefined)
  await view.commands.deleteCategory('category-fixture', 4)
  await flushPromises()
  expect(view.current().categories).toEqual([])
  expect(view.wrapper.text()).not.toContain('分类 v4')
})

it.each([1, 2])('已确认删除 v2 后，迟到分类写响应 v%s 和旧快照不能恢复已删除分类', async version => {
  const initial = { categories: snapshot(1).categories, items: [] }
  vi.mocked(inventoryApi.list).mockResolvedValue(initial)
  const view = await host('/inventory?view=categories')
  const update = deferred<Inventory['categories'][number]>()
  vi.spyOn(inventoryApi, 'updateCategory').mockReturnValue(update.promise)
  vi.spyOn(inventoryApi, 'deleteCategory').mockResolvedValue(undefined)
  vi.mocked(inventoryApi.list).mockRejectedValue(Error('fixture 回读失败'))
  const updating = view.commands.updateCategory('category-fixture', { name: '迟到编辑', kind: 'food', version: 1 })
  view.client.setQueryData(view.queryKey, { categories: snapshot(2).categories, items: [] })
  await view.commands.deleteCategory('category-fixture', 2)
  expect(view.current().categories).toEqual([])
  update.resolve(snapshot(version).categories[0]!)
  await updating
  await flushPromises()
  expect(view.current().categories).toEqual([])
  expect(view.wrapper.find(`[aria-label="编辑分类 分类 v${version}"]`).exists()).toBe(false)
  vi.mocked(inventoryApi.list).mockResolvedValue({ categories: snapshot(2).categories, items: [] })
  await view.client.refetchQueries({ queryKey: view.queryKey })
  expect(view.current().categories).toEqual([])
  vi.mocked(inventoryApi.list).mockResolvedValue({ categories: snapshot(3).categories, items: [] })
  await view.client.refetchQueries({ queryKey: view.queryKey })
  expect(view.current().categories[0]).toMatchObject({ name: '分类 v3', version: 3 })
})

it.each([
  { change: 'same-owner-generation', outcome: 'reject' },
  { change: 'other-user', outcome: 'reject' },
  { change: 'same-generation-record', outcome: 'reject' },
  { change: 'same-owner-generation', outcome: 'resolve' },
  { change: 'other-user', outcome: 'resolve' },
  { change: 'same-generation-record', outcome: 'resolve' },
] as const)('$change 后旧请求 $outcome 不清新记录、不污染新操作，原请求仍可确认', async ({ change, outcome }) => {
  const original: PendingInventory = {
    version: 1, kind: 'item', requestId: '11111111-1111-4111-8111-111111111111',
    body: {
      name: '旧请求', spec: '', category_id: null, appearance: null,
      batch: { location: '', status: 'have', expires_on: '' },
    },
  }
  const replacement: PendingInventory = {
    ...original, requestId: '22222222-2222-4222-8222-222222222222',
    body: { ...original.body, name: '新请求' },
  }
  const originalOwner = '7:2026-11-04'
  const nextOwner = change === 'other-user' ? '8:2026-11-04' : originalOwner
  writePending(sessionStorage, originalOwner, original)
  const view = await host()
  const response = deferred<Inventory['items'][number]>()
  vi.spyOn(inventoryApi, 'create').mockReturnValueOnce(response.promise)
    .mockResolvedValue(snapshot(2).items[0]!)
  await button(view.wrapper, '确认上次保存').trigger('click')
  await flushPromises()
  if (nextOwner === originalOwner) clearPending(sessionStorage, originalOwner)
  writePending(sessionStorage, nextOwner, replacement)
  if (change === 'other-user') {
    vi.mocked(profileApi.get).mockResolvedValue({
      id: 8, username: 'next-fixture', nickname: '', email: '', avatar: '', bio: '', created_at: '2026-11-04',
    })
    session.userId = 8
  }
  if (change !== 'same-generation-record') session.sessionGeneration++
  await flushPromises()
  expect(readPending(sessionStorage, nextOwner)).toEqual(replacement)
  if (outcome === 'reject') response.reject(Object.assign(Error('旧请求业务拒绝'), { status: 404 }))
  else response.resolve(snapshot(2).items[0]!)
  await flushPromises()
  expect(readPending(sessionStorage, nextOwner)).toEqual(replacement)
  expect(view.wrapper.text()).not.toContain('旧请求业务拒绝')
  expect(view.wrapper.text()).not.toContain('会话已变化，请重新读取物品状态')
  if (change === 'other-user') expect(readPending(sessionStorage, originalOwner)).toEqual(original)
  const confirm = button(view.wrapper, '确认上次保存')
  expect(confirm.attributes('disabled')).toBeUndefined()
  await confirm.trigger('click')
  await flushPromises()
  expect(readPending(sessionStorage, nextOwner)).toBeNull()
  expect(inventoryApi.create).toHaveBeenLastCalledWith({
    name: '新请求', spec: '', category_id: null, appearance: null,
    batch: { location: '', status: 'have', expires_on: '' },
    request_id: '22222222-2222-4222-8222-222222222222',
  }, expect.any(Object))
})

it.each(['business', 'renewal'] as const)('当前分类请求遇到 %s 404 时仍正确处理确认记录与物品草稿', async failure => {
  const record: PendingInventory = {
    version: 1, kind: 'category', requestId: '33333333-3333-4333-8333-333333333333',
    body: { name: '新分类', parent_id: null, kind: 'food', appearance: null, sort_order: 0 },
    draft: {
      editing: null,
      item: { name: '待恢复物品草稿', spec: '250ml', category_id: null, appearance: null },
      batch: { location: '冰箱', status: 'have', expires_on: '' },
    },
  }
  const owner = '7:2026-11-04'
  writePending(sessionStorage, owner, record)
  const view = await host()
  vi.spyOn(inventoryApi, 'createCategory').mockRejectedValue(failure === 'renewal'
    ? new SessionUnavailableError(404)
    : Object.assign(Error('fixture 分类拒绝'), { status: 404 }))
  await button(view.wrapper, '确认上次保存').trigger('click')
  await flushPromises()
  if (failure === 'renewal') {
    expect(readPending(sessionStorage, owner)).toEqual(record)
    expect(view.wrapper.find('#inventory-editor').exists()).toBe(false)
    expect(view.wrapper.text()).toContain('登录续期暂时不可用')
  } else {
    expect(readPending(sessionStorage, owner)).toBeNull()
    expect((view.wrapper.get('#inventory-editor input').element as HTMLInputElement).value).toBe('待恢复物品草稿')
    expect(view.wrapper.text()).toContain('物品草稿已恢复')
  }
})
