import { test, expect, type Page } from '@playwright/test'
import type { Inventory, InventoryItem, ItemCategory, StockBatch } from '../src/modules/inventory/index'
import { financeFixture } from './fixtures/financeApp'
import { openHomeCanvas } from './homeCanvas'

// Route all API traffic into in-memory fixtures, never mutate the shared Demo.
async function fixture(page: Page, hash = '/inventory') {
  const errors = await financeFixture(page, 'rail', { clock: false, navigation: false })
  const apiOrigin = new URL(process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550').origin
  const homeReadFixtures = new Set([
    '/statistics/overview', '/statistics/categories', '/statistics/trend', '/transactions', '/budgets/summary', '/debt/summary',
    '/lendings/summary', '/family/summary', '/ai/reports', '/budgets',
  ])
  const category = (id: string, name: string, rest: Partial<ItemCategory> = {}): ItemCategory =>
    ({ id, name, parent_id: null, kind: 'food', appearance: null, sort_order: 0, archived: false, version: 1, ...rest })
  const batch = (id: string, location: string, status: StockBatch['status'], expires_on = ''): StockBatch =>
    ({ id, item_id: 'milk', location, status, expires_on, quantity: null, unit: '', opened_on: '', confirmed_on: '2026-10-27', version: 1 })
  const item = (id: string, name: string, category_id: string, batches: StockBatch[] = []): InventoryItem =>
    ({ id, name, category_id, batches, spec: '', appearance: null, archived: false, version: 1, barcode: '', need_restock: false, created_at: '', updated_at: '' })
  const state: Inventory = { categories: [category('food', '食品'), category('vegetable', '蔬菜', { parent_id: 'food' }), category('dairy', '奶制品', { parent_id: 'food' }), category('medicine', '药箱', { kind: 'medicine', sort_order: 1 }), category('travel', '旅行用品', { kind: 'other', sort_order: 2 }), category('daily', '日用品', { kind: 'daily', sort_order: 3 })], items: [item('milk', '牛奶', 'dairy', [batch('cold', '冰箱冷藏', 'none'), batch('frozen', '冰箱冷冻', 'have', '2020-01-01')]), item('tomato', '番茄', 'vegetable'), item('food-item', '杂粮', 'food'), item('med-item', '纱布', 'medicine')] }
  state.items[0]!.barcode = '00123456'
  const failures = { category: false, expire: false, reject: false }
  const requests: { method: string; path: string; body: any }[] = []
  await page.route('https://api.iconify.design/**', r => r.abort())
  await page.route('**/api/v1/**', async route => {
    const req = route.request(), method = req.method(), url = new URL(req.url()), path = url.pathname.replace('/api/v1', '')
    let data: unknown = []
    if(path==='/auth/login') {failures.expire=false;data={access_token:'inventory-organization-test',expires_in:3600}}
    else if(path==='/auth/refresh' && failures.expire) return route.fulfill({status:401,json:{message:'会话失效'}})
    else if (path === '/auth/refresh') data = { access_token: 'inventory-organization-test', expires_in: 3600 }
    else if (path === '/auth/status') data = { initialized: true }
    else if (path === '/auth/profile') data = { id: 912, username: 'Organization demo', created_at: '2026-10-27T00:00:00Z' }
    else if (path === '/inventory' && method === 'GET') data = state
    else if (path === '/inventory/categories' && method === 'POST') {
      const body = req.postDataJSON(); requests.push({ method, path, body }); if(failures.reject) return route.fulfill({status:422,json:{message:'上级分类已不可用'}}); if(failures.expire) return route.fulfill({status:401,json:{message:'会话失效'}}); if(failures.category) { failures.category=false; return route.fulfill({status:503,json:{message:'暂时无法保存分类'}}) } const saved = category(`new-${state.categories.length}`, body.name, body); state.categories.push(saved); data = saved
    } else if (path.startsWith('/inventory/categories/') && method === 'PUT') {
      const body=req.postDataJSON(), index=state.categories.findIndex(c=>c.id===path.split('/').pop()); state.categories[index]={...state.categories[index]!,...body,version:body.version+1};data=state.categories[index]
    } else if (path === '/inventory/items' && method === 'POST') {
      const body = req.postDataJSON(); requests.push({ method, path, body }); const saved = { ...item(`item-${state.items.length}`, body.name, body.category_id), ...body, batches: [batch('new-batch', body.batch.location, body.batch.status, body.batch.expires_on)] }; state.items.push(saved); data = saved
    } else if (path.endsWith('/batches') && method === 'POST') {
      const body = req.postDataJSON()
      requests.push({ method, path, body })
      const target = state.items.find(i => i.id === path.split('/')[3])!
      target.batches.push({ ...batch('added', body.location, body.status, body.expires_on), ...body, item_id: target.id })
      if (body.status === 'have') target.need_restock = false
      target.version++
      data = target
    } else if (path.includes('/batches/') && method === 'PUT') {
      const body = req.postDataJSON()
      requests.push({ method, path, body })
      const target = state.items.find(i => i.id === path.split('/')[3])!
      const current = target.batches.find(b => b.id === path.split('/').pop())!
      Object.assign(current, body, { version: current.version + 1 })
      target.version++
      data = target
    } else if (path.startsWith('/inventory/items/') && method === 'PUT') {
      const body = req.postDataJSON(); requests.push({ method, path, body }); const index = state.items.findIndex(i => i.id === path.split('/').pop()); state.items[index] = { ...state.items[index]!, ...body, version: body.version + 1 }; data = state.items[index]
    } else if (method !== 'GET') { await route.abort(); throw new Error(`Unexpected mutation ${method} ${path}`) }
    else if (['/accounts', '/categories'].includes(path)) data = { list: [] }
    else if (homeReadFixtures.has(path) && url.origin === apiOrigin) return route.fallback()
    else { await route.abort(); throw new Error(`Missing read fixture ${method} ${path}`) }
    await route.fulfill({ json: { code: 0, data } })
  })
  await page.goto(`/#${hash}`)
  await expect(page.getByRole('button', { name: '添加物品', exact: true })).toBeEnabled()
  return { state, requests, errors, failures }
}

async function setFilters(page:Page, options:{category?:{id:string;name:string};location?:string}) {
  if(page.viewportSize()!.width<=600) {
    await page.getByRole('button',{name:'筛选物品',exact:true}).click()
    const sheet=page.getByRole('dialog',{name:'筛选物品',exact:true})
    if(options.category) await sheet.getByRole('button',{name:options.category.name,exact:true}).click()
    if(options.location!==undefined) await sheet.getByRole('button',{name:options.location||'全部位置',exact:true}).click()
    await sheet.getByRole('button',{name:/^显示 /}).click()
  } else {
    if(options.category) await page.getByLabel('筛选子分类',{exact:true}).selectOption(options.category.id)
    if(options.location!==undefined) await page.getByLabel('筛选位置',{exact:true}).selectOption(options.location)
  }
}

for (const width of [390, 1440]) {
  test(`location scope uses only matching batch status and expiry ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 }); const controls = await fixture(page)
    await setFilters(page,{location:'冰箱冷藏'})
    const row = page.locator('.inventory-row-button').filter({ hasText: '牛奶' })
    await expect(row.locator('.stock-badge')).toHaveText('用完')
    await expect(row).not.toContainText('冰箱冷冻')
    await expect(row).not.toContainText('过期')
    await row.click()
    const detail = page.getByRole('dialog', { name: '牛奶', exact: true })
    await expect(detail).toContainText('冰箱冷藏')
    await expect(detail.locator('.inventory-batch')).toHaveCount(1)
    await detail.getByRole('button', { name: '查看全部存放', exact: true }).click()
    await expect(detail.locator('.inventory-batch')).toHaveCount(2)
    await detail.getByRole('button', { name: '编辑物品', exact: true }).click()
    const editor = page.getByRole('dialog', { name: '编辑物品', exact: true })
    await expect(editor.getByLabel('物品名称', { exact: true })).toHaveValue('牛奶')
    await page.keyboard.press('Escape')
    await expect(editor).toHaveCount(0)
    await expect(detail.getByRole('button', { name: '编辑物品', exact: true })).toBeFocused()
    await expect(detail.locator('.inventory-batch')).toHaveCount(2)
    for (const [action, title] of [['更新库存 未填日期 冰箱冷藏', '更新库存'], ['补一批', '补一批']]) {
      const trigger = detail.getByRole('button', { name: action, exact: true })
      await trigger.click()
      const batchEditor = page.getByRole('dialog', { name: title, exact: true })
      await expect(batchEditor).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(batchEditor).toHaveCount(0)
      await expect(trigger).toBeFocused()
    }
    await page.keyboard.press('Escape')
    await expect(row).toBeFocused()
    await row.click()
    await expect(detail.locator('.inventory-batch')).toHaveCount(1)
    expect(controls.requests).toEqual([])
    expect(controls.errors).toEqual([])
  })
  test(`discarding a nested inventory draft restores its detail action ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const controls = await fixture(page)
    const row = page.getByRole('button', { name: '查看 牛奶', exact: true })
    await row.click()
    const detail = page.getByRole('dialog', { name: '牛奶', exact: true })
    const actions = [
      { name: '编辑物品', title: '编辑物品', field: '物品名称', value: '低脂牛奶' },
      { name: '更新库存 未填日期 冰箱冷藏', title: '更新库存', field: '存放位置（选填）', value: '厨房' },
      { name: '补一批', title: '补一批', field: '存放位置（选填）', value: '厨房' },
    ]
    for (const action of actions) {
      const trigger = detail.getByRole('button', { name: action.name, exact: true })
      await trigger.click()
      const editor = page.getByRole('dialog', { name: action.title, exact: true })
      const field = editor.getByLabel(action.field, { exact: true })
      await field.fill(action.value)
      await editor.getByRole('button', { name: '取消', exact: true }).click()
      const confirmation = page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true })
      await confirmation.getByRole('button', { name: '继续编辑', exact: true }).click()
      await expect(field).toHaveValue(action.value)
      await expect.poll(() => editor.evaluate(element => element.contains(document.activeElement))).toBe(true)
      await editor.getByRole('button', { name: '取消', exact: true }).click()
      await confirmation.getByRole('button', { name: '放弃修改', exact: true }).click()
      await expect(confirmation).toHaveCount(0)
      await expect(editor).toHaveCount(0)
      await expect(trigger).toBeFocused()
    }
    await detail.getByRole('button', { name: '关闭牛奶', exact: true }).click()
    await expect(row).toBeFocused()
    expect(controls.requests).toEqual([])
    expect(controls.errors).toEqual([])
  })
  test(`category navigation parent leaf URL and scoped adding ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 }); const controls = await fixture(page, '/inventory?category_id=food')
    await expect(page.locator('.inventory-row-button')).toHaveCount(3)
    await setFilters(page,{category:{id:'vegetable',name:'蔬菜'}})
    await expect(page.locator('.inventory-row-button')).toHaveCount(1)
    await expect(page).toHaveURL(/category_id=vegetable/)
    await page.reload()
    await expect(page.locator('.inventory-row-button')).toHaveCount(1)
    await page.getByRole('button', { name: '添加物品', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '添加物品', exact: true })
    await expect(dialog.getByRole('button', { name: '物品分类', exact: true })).toContainText('食品 / 蔬菜')
    await dialog.getByLabel('物品名称', { exact: true }).fill('菠菜')
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(page.locator('.inventory-row-button').filter({ hasText: '菠菜' })).toBeVisible()
    expect(controls.requests[controls.requests.length-1]?.body.category_id).toBe('vegetable')
    await page.screenshot({ path: info.outputPath(`browse-${width}.png`), animations: 'disabled' })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(controls.errors).toEqual([])
  })
}

for (const width of [390, 1440]) {
  test(`inline category creation preserves item draft and cancel keeps saved category ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 }); const controls = await fixture(page, '/inventory?category_id=food&location=冰箱冷藏')
    await page.getByRole('button', { name: '添加物品', exact: true }).first().click()
    let dialog = page.getByRole('dialog', { name: '添加物品', exact: true })
    await dialog.getByLabel('物品名称', { exact: true }).fill('新饮料')
    await expect(dialog.getByLabel('存放位置（选填）')).toHaveValue('冰箱冷藏')
    await dialog.getByRole('button', { name: '物品分类', exact: true }).click()
    let picker = page.getByRole('dialog', { name: '选择分类', exact: true })
    await picker.getByRole('button', { name: /新建子分类/ }).click()
    const categoryDialog = page.getByRole('dialog', { name: '添加分类', exact: true })
    await expect(categoryDialog.getByLabel('上级分类', { exact: true })).toHaveValue('food')
    await categoryDialog.getByLabel('分类名称', { exact: true }).fill('饮料')
    await categoryDialog.getByRole('button', { name: '保存', exact: true }).click()
    dialog = page.getByRole('dialog', { name: '添加物品', exact: true })
    await expect(dialog.getByLabel('物品名称', { exact: true })).toHaveValue('新饮料')
    await expect(dialog.getByRole('button', { name: '物品分类', exact: true })).toContainText('食品 / 饮料')
    await expect(dialog.getByRole('button', { name: '物品分类', exact: true })).toBeFocused()
    await expect(dialog.getByLabel('存放位置（选填）')).toHaveValue('冰箱冷藏')
    await page.screenshot({ path: info.outputPath(`inline-draft-${width}.png`), animations: 'disabled' })
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await page.getByRole('button', { name: '放弃修改', exact: true }).click()
    await page.reload()
    await page.getByRole('button', { name: '物品更多操作' }).click()
    await page.getByRole('menuitem', { name: '管理分类', exact: true }).click()
    await page.getByRole('searchbox', { name: '搜索分类' }).fill('饮料')
    await expect(page.getByRole('button', { name: '编辑分类 饮料', exact: true })).toBeVisible()
    expect(controls.requests.filter(r => r.path === '/inventory/items')).toHaveLength(0)
    expect(controls.errors).toEqual([])
  })
  test(`unavailable filters do not broaden results and expiry returns to context ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 }); await fixture(page, '/inventory?category_id=removed')
    await expect(page.locator('.inventory-row-button')).toHaveCount(0)
    await expect(page.getByRole('status').filter({ hasText: '这个分类已不可用' })).toBeVisible()
    await page.getByRole('button', { name: '查看全部分类', exact: true }).click()
    await expect(page.locator('.inventory-row-button')).toHaveCount(4)
    await page.getByRole('navigation', { name: '一级分类' }).getByRole('button', { name: '食品', exact: true }).click()
    await setFilters(page,{location:'冰箱冷冻'})
    await page.getByRole('button', { name: '到期清单', exact: true }).click()
    await page.getByRole('button', { name: '已过期', exact: true }).click()
    await expect(page.locator('.inventory-row-button')).toHaveCount(1)
    await page.getByRole('button', { name: '返回物品', exact: true }).click()
    await expect(page).toHaveURL(/category_id=food/)
    if(width>600) await expect(page.getByLabel('筛选位置', { exact: true })).toHaveValue('冰箱冷冻')
    else await expect(page.getByRole('button',{name:'清除位置 冰箱冷冻',exact:true})).toBeVisible()
    await page.goBack()
    await expect(page.getByRole('heading', { name: '到期清单', exact: true })).toBeVisible()
    await expect(page.locator('.inventory-row-button')).toHaveCount(1)
  })
}

for (const width of [320, 768]) {
  test(`more categories full path selection and dark narrow layout ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 }); const controls = await fixture(page)
    const base = controls.state.categories[0]!
    controls.state.categories.push(...Array.from({ length: 8 }, (_, i) => ({ ...base, id: `extra-${i}`, name: `长名称家庭自定义分类${i}`, sort_order: 10+i })))
    await page.reload()
    await page.getByRole('button', { name: '所有分类', exact: true }).click()
    const picker = page.getByRole('dialog', { name: '选择分类', exact: true })
    await picker.getByRole('searchbox').fill('长名称家庭自定义分类7')
    await picker.getByRole('button', { name: '选择 长名称家庭自定义分类7', exact: true }).click()
    await expect(page.getByRole('button', { name: '所有分类', exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('heading', { name: '长名称家庭自定义分类7里还没有物品' })).toBeVisible()
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await page.screenshot({ path: info.outputPath(`overflow-dark-${width}.png`), animations: 'disabled' })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(controls.errors).toEqual([])
  })
}
test('category retry keeps original request and suspended item custom appearance', async ({ page }) => {
  const controls = await fixture(page, '/inventory?category_id=food')
  await page.getByRole('button', { name: '添加物品', exact: true }).first().click()
  let item = page.getByRole('dialog', { name: '添加物品', exact: true })
  await item.getByLabel('物品名称', { exact: true }).fill('面包')
  await item.getByRole('button', { name: '选择外观', exact: true }).click()
  const appearance = page.getByRole('dialog', { name: '选择外观', exact: true })
  await appearance.getByRole('button', { name: 'Emoji', exact: true }).click()
  await appearance.getByRole('button', { name: '选择 🥛', exact: true }).click()
  await appearance.getByRole('button', { name: '使用此外观', exact: true }).click()
  await item.getByRole('button', { name: '物品分类', exact: true }).click()
  await page.getByRole('dialog', { name: '选择分类', exact: true }).getByRole('button', { name: /新建子分类/ }).click()
  const category = page.getByRole('dialog', { name: '添加分类', exact: true })
  await category.getByLabel('分类名称', { exact: true }).fill('面点')
  controls.failures.category = true
  await category.getByRole('button', { name: '保存', exact: true }).click()
  await expect(category.getByRole('alert')).toContainText('暂时无法保存分类')
  await category.getByRole('button', { name: '确认上次保存', exact: true }).click()
  item = page.getByRole('dialog', { name: '添加物品', exact: true })
  await expect(item.getByLabel('物品名称', { exact: true })).toHaveValue('面包')
  await expect(item).toContainText('自定义外观')
  await item.getByRole('button', { name: '物品分类', exact: true }).click()
  const picker = page.getByRole('dialog', { name: '选择分类', exact: true })
  await picker.getByRole('button', { name: '全部', exact: true }).click()
  await item.getByRole('button', { name: '保存', exact: true }).click()
  await expect(item).toHaveCount(0)
  const posts = controls.requests.filter(r => r.path === '/inventory/categories')
  expect(posts).toHaveLength(2)
  expect(posts[1]!.body.request_id).toBe(posts[0]!.body.request_id)
  expect(controls.requests[controls.requests.length-1]!.body).toMatchObject({ category_id: 'food', appearance: { kind: 'emoji', value: '🥛' } })
  await expect(page.locator('.inventory-row-button').filter({ hasText: '面包' })).toContainText('🥛')
  expect(controls.errors).toEqual([])
})
test('saving a child keeps its parent expanded and returns focus', async ({ page }) => {
  await fixture(page)
  await page.getByRole('button', { name: '物品更多操作' }).click()
  await page.getByRole('menuitem', { name: '管理分类', exact: true }).click()
  await page.getByRole('button', { name: '展开分类 食品', exact: true }).click()
  await page.getByRole('button', { name: '编辑分类 蔬菜', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '编辑分类', exact: true })
  await editor.getByLabel('分类名称', { exact: true }).fill('新鲜蔬菜')
  await editor.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('button', { name: '收起分类 食品', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '编辑分类 新鲜蔬菜', exact: true })).toBeFocused()
})
for(const recovery of ['reload','login']) test(`pending inline category restores its item draft after ${recovery}`, async ({ page }) => {
  const controls = await fixture(page, '/inventory?category_id=food')
  await page.getByRole('button', { name: '添加物品', exact: true }).click()
  let item = page.getByRole('dialog', { name: '添加物品', exact: true })
  await item.getByLabel('物品名称', { exact: true }).fill('重新登录后继续填写')
  await item.getByRole('button', { name: '物品分类', exact: true }).click()
  await page.getByRole('dialog', { name: '选择分类', exact: true }).getByRole('button', { name: '新建子分类' }).click()
  let category = page.getByRole('dialog', { name: '添加分类', exact: true })
  await category.getByLabel('分类名称', { exact: true }).fill('早餐')
  controls.failures.category = recovery==='reload'
  controls.failures.expire = recovery==='login'
  await category.getByRole('button', { name: '保存', exact: true }).click()
  if(recovery==='login') {
    await expect(page).toHaveURL(/login/)
    await page.getByLabel('密码',{exact:true}).fill('TestOnly123!')
    await page.getByRole('button',{name:'解锁',exact:true}).click()
    await expect(page).toHaveURL(/\/#\/$/)
    await page.goto('/#/inventory')
  } else {
    await expect(category.getByRole('alert')).toBeVisible()
    page.on('dialog', d => d.accept())
    await page.reload()
  }
  await page.getByRole('button', { name: '确认上次保存', exact: true }).click()
  item = page.getByRole('dialog', { name: '添加物品', exact: true })
  await expect(item.getByLabel('物品名称', { exact: true })).toHaveValue('重新登录后继续填写')
  await expect(item.getByRole('button', { name: '物品分类', exact: true })).toContainText('食品 / 早餐')
})

for(const recovery of ['reload','closed dialog']) test(`rejected category recovery preserves the original item draft after ${recovery}`, async ({ page }) => {
  const controls = await fixture(page, '/inventory?category_id=food')
  await page.getByRole('button', { name: '添加物品', exact: true }).click()
  let item = page.getByRole('dialog', { name: '添加物品', exact: true })
  await item.getByLabel('物品名称', { exact: true }).fill('不能丢失的草稿')
  await item.getByRole('button', { name: '物品分类', exact: true }).click()
  await page.getByRole('dialog', { name: '选择分类', exact: true }).getByRole('button', { name: '新建子分类' }).click()
  const category = page.getByRole('dialog', { name: '添加分类', exact: true })
  await category.getByLabel('分类名称', { exact: true }).fill('早餐')
  controls.failures.category = true
  await category.getByRole('button', { name: '保存', exact: true }).click()
  await expect(category.getByRole('alert')).toBeVisible()
  if(recovery==='reload') {
    page.on('dialog', d => d.accept())
    await page.reload()
  } else await category.getByRole('button',{name:'取消',exact:true}).click()
  controls.failures.reject = true
  await page.getByRole('button', { name: '确认上次保存', exact: true }).click()
  item = page.getByRole('dialog', { name: '添加物品', exact: true })
  await expect(item.getByLabel('物品名称', { exact: true })).toHaveValue('不能丢失的草稿')
  await expect(item.getByRole('alert')).toContainText('上级分类已不可用')
  await expect(item.getByRole('button', { name: '物品分类', exact: true })).toContainText('食品')
  await item.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.locator('.inventory-row-button').filter({ hasText: '不能丢失的草稿' })).toBeVisible()
  expect(controls.requests.filter(r => r.path === '/inventory/items')).toHaveLength(1)
})

for(const width of [320,390,768,1440]) test(`inventory header stays readable and every action reachable ${width}`, async ({ page }, info) => {
  await page.setViewportSize({width,height:900});await fixture(page)
  const title=page.getByRole('heading',{name:'物品',exact:true})
  const box=await title.boundingBox()
  expect(box!.height).toBeLessThan(32)
  for(const action of await page.locator('.finance-page-head button').all()) {
    const bounds=await action.boundingBox()
    expect(bounds!.x).toBeGreaterThanOrEqual(0)
    expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width)
    expect(bounds!.width).toBeGreaterThanOrEqual(44)
  }
  await page.screenshot({path:info.outputPath(`header-${width}.png`),animations:'disabled'})
})

// A filter draft must never change the live scope before Apply.
test('mobile filters apply together cancel safely and clear one condition', async ({page},info) => {
  await page.setViewportSize({width:390,height:844});await fixture(page,'/inventory?category_id=food')
  const trigger=page.getByRole('button',{name:'筛选物品',exact:true})
  await trigger.click()
  let sheet=page.getByRole('dialog',{name:'筛选物品',exact:true})
  await sheet.getByRole('button',{name:'奶制品',exact:true}).click()
  await sheet.getByRole('button',{name:'冰箱冷藏',exact:true}).click()
  await expect(page).toHaveURL(/category_id=food$/)
  await expect(sheet.getByRole('button',{name:'显示 1 种物品',exact:true})).toBeEnabled()
  await page.screenshot({path:info.outputPath('filter-sheet-390.png'),animations:'disabled'})
  await sheet.getByRole('button',{name:'关闭筛选物品',exact:true}).click()
  await expect(trigger).toBeFocused()
  await trigger.click();sheet=page.getByRole('dialog',{name:'筛选物品',exact:true})
  await expect(sheet.getByRole('button',{name:'全部子类',exact:true})).toHaveAttribute('aria-pressed','true')
  await sheet.getByRole('button',{name:'奶制品',exact:true}).click()
  await sheet.getByRole('button',{name:'冰箱冷藏',exact:true}).click()
  await sheet.getByRole('button',{name:'显示 1 种物品',exact:true}).click()
  await expect(page).toHaveURL(/category_id=dairy.*location=/)
  await expect(page.locator('.inventory-row-button')).toHaveCount(1)
  await expect(page.locator('.inventory-row-button .stock-badge')).toHaveText('用完')
  await page.getByRole('button',{name:'清除位置 冰箱冷藏',exact:true}).click()
  await expect(page).not.toHaveURL(/location=/)
  await expect(page).toHaveURL(/category_id=dairy/)
  await expect(page.locator('.inventory-row-button .stock-badge')).toHaveText('有')
  await page.goBack();await expect(page).toHaveURL(/category_id=food$/)
})
test('desktop subcategory filter preserves list meaning with compact toolbar', async ({page},info) => {
  await page.setViewportSize({width:1440,height:1000});await fixture(page,'/inventory?category_id=food')
  await page.getByLabel('筛选子分类',{exact:true}).selectOption('vegetable')
  await expect(page.locator('.inventory-row-button')).toHaveCount(1)
  await expect(page.locator('.inventory-row-button')).toContainText('番茄')
  await expect(page).toHaveURL(/category_id=vegetable/)
  await page.getByLabel('筛选子分类',{exact:true}).selectOption('food')
  await expect(page.locator('.inventory-row-button')).toHaveCount(3)
  await page.screenshot({path:info.outputPath('quiet-desktop.png'),animations:'disabled'})
})

for(const width of [390,1440]) test(`expiry list can switch root category and return to all without losing location ${width}`,async({page},info)=>{
  await page.setViewportSize({width,height:900})
  const control=await fixture(page,'/inventory?view=expiry&category_id=food&location=冰箱冷冻&expiry=expired')
  control.state.items[3]!.batches=[{...control.state.items[0]!.batches[1]!,id:'medicine-batch',item_id:'med-item'}]
  await page.reload()
  await page.getByRole('button',{name:'筛选到期分类',exact:true}).click()
  const picker=page.getByRole('dialog',{name:'选择分类',exact:true})
  await picker.getByRole('searchbox',{name:'搜索分类',exact:true}).fill('药箱')
  await picker.getByRole('button',{name:'选择 药箱',exact:true}).click()
  await expect(page).toHaveURL(/view=expiry/)
  await expect(page).toHaveURL(/category_id=medicine/)
  await expect(page).toHaveURL(/expiry=expired/)
  await expect(page.locator('.inventory-row-button')).toHaveCount(1)
  await expect(page.locator('.inventory-row-button')).toContainText('纱布')
  await page.getByRole('button',{name:'筛选到期分类',exact:true}).click()
  await picker.getByRole('button',{name:'全部分类',exact:true}).click()
  await expect(page).not.toHaveURL(/category_id=/)
  await expect(page).toHaveURL(/location=/)
  await expect(page.locator('.inventory-row-button')).toHaveCount(2)
  await page.screenshot({path:info.outputPath(`expiry-${width}.png`),animations:'disabled'})
})

test('filter dialog restores focus after changing from mobile to desktop',async({page})=>{
  await page.setViewportSize({width:390,height:844});await fixture(page)
  await page.getByRole('button',{name:'筛选物品',exact:true}).click()
  await page.setViewportSize({width:768,height:900})
  await page.getByRole('button',{name:'关闭筛选物品',exact:true}).click()
  await expect(page.getByRole('button',{name:'添加物品',exact:true})).toBeFocused()
})

test('filter dialog restores focus when reset removes empty inventory toolbar',async({page})=>{
  await page.setViewportSize({width:390,height:844});const control=await fixture(page,'/inventory?location=冰箱冷藏')
  control.state.items=[];await page.reload()
  await page.getByRole('button',{name:'筛选物品',exact:true}).click()
  const sheet=page.getByRole('dialog',{name:'筛选物品',exact:true})
  await sheet.getByRole('button',{name:'重置',exact:true}).click()
  await sheet.getByRole('button',{name:'显示 0 种物品',exact:true}).click()
  await expect(page.getByRole('button',{name:'筛选物品',exact:true})).toHaveCount(0)
  await expect(page.getByRole('button',{name:'添加物品',exact:true})).toBeFocused()
})

for(const width of [390,1440]) {
  test(`empty inventory reduces filters but keeps scoped adding and management ${width}`,async({page},info)=>{
    await page.setViewportSize({width,height:900});const control=await fixture(page)
    control.state.items=[];await page.reload()
    await expect(page.getByLabel('搜索物品',{exact:true})).toHaveCount(0)
    await page.getByRole('navigation',{name:'一级分类'}).getByRole('button',{name:'食品',exact:true}).click()
    await expect(page.getByRole('heading',{name:'食品里还没有物品',exact:true})).toBeVisible()
    await page.getByRole('button',{name:'添加物品',exact:true}).click()
    const editor=page.getByRole('dialog',{name:'添加物品',exact:true})
    await expect(editor.getByRole('button',{name:'物品分类',exact:true})).toContainText('食品')
    await editor.getByRole('button',{name:'取消',exact:true}).click()
    await page.screenshot({path:info.outputPath(`empty-${width}.png`),animations:'disabled'})
    await page.getByRole('button',{name:'物品更多操作',exact:true}).click()
    await page.getByRole('menuitem',{name:'管理分类',exact:true}).click()
    await expect(page.getByRole('heading',{name:'物品分类',exact:true})).toBeVisible()
  })
  test(`long inventory list stays readable and search recovers from no results ${width}`,async({page},info)=>{
    await page.setViewportSize({width,height:900});const control=await fixture(page,'/inventory?category_id=food')
    const milk=control.state.items[0]!
    control.state.items=Array.from({length:35},(_,index)=>({...milk,id:`row-${index}`,name:index===0?'长名称家庭早餐无添加纯牛奶独立包装':`日常食品 ${index+1}`}))
    await page.reload()
    await expect(page.locator('.inventory-row-button')).toHaveCount(35)
    await page.screenshot({path:info.outputPath(`list-${width}.png`),animations:'disabled'})
    const last=page.locator('.inventory-row-button').last();await last.scrollIntoViewIfNeeded()
    const row=await last.boundingBox()
    expect(row!.x+row!.width).toBeLessThanOrEqual(width)
    if(width<600) {
      const navigation=page.locator('.workspace-mobile-nav')
      await expect(navigation).toBeVisible()
      const nav=await navigation.boundingBox()
      expect(row!.y+row!.height).toBeLessThanOrEqual(nav!.y)
    }
    await page.getByLabel('搜索物品',{exact:true}).fill('不存在的物品')
    await expect(page.getByRole('heading',{name:'没有匹配的物品',exact:true})).toBeVisible()
    await expect(page.getByLabel('搜索物品',{exact:true})).toBeVisible()
    await page.getByRole('button',{name:'清除筛选',exact:true}).click()
    await expect(page.locator('.inventory-row-button')).toHaveCount(35)
  })
}

for(const width of [320,390,1440]) for(const dark of [false,true]) {
  test(`inventory editor and category manager preserve native controls ${width} ${dark?'dark':'light'}`,async({page},info)=>{
    await page.setViewportSize({width,height:width===320?568:width===390?844:900})
    const control=await fixture(page,'/inventory?category_id=food')
    await page.evaluate(dark=>document.documentElement.classList.toggle('dark',dark),dark)
    await page.getByRole('button',{name:'添加物品',exact:true}).click()
    const editor=page.getByRole('dialog',{name:'添加物品',exact:true})
    await editor.getByLabel('物品名称',{exact:true}).fill('燕麦片')
    await editor.getByLabel('规格（选填）',{exact:true}).fill('500g')
    await editor.getByLabel('存放位置（选填）',{exact:true}).fill('厨房柜')
    await editor.getByRole('radio',{name:'有',exact:true}).focus()
    await editor.getByRole('radio',{name:'有',exact:true}).press('ArrowRight')
    await expect(editor.getByRole('radio',{name:'少量',exact:true})).toBeChecked()
    await editor.getByLabel('到期日（选填）',{exact:true}).fill('2027-01-01')
    await expect(editor.locator('..')).not.toHaveClass(/finance-dialog-enter/)
    const bounds=await editor.boundingBox()
    expect(bounds!.y).toBeGreaterThanOrEqual(0)
    expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(page.viewportSize()!.height)
    await expect(editor.getByRole('button',{name:'保存',exact:true})).toBeInViewport()
    expect(await editor.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true)
    await page.screenshot({path:info.outputPath('item-create.png'),animations:'disabled'})
    await editor.getByRole('button',{name:'保存',exact:true}).click()
    await expect(editor).toHaveCount(0)
    expect(control.requests[control.requests.length-1]?.body.batch.status).toBe('low')
    await page.getByRole('button',{name:'查看 燕麦片',exact:true}).click()
    await page.getByRole('dialog',{name:'燕麦片',exact:true}).getByRole('button',{name:'编辑物品',exact:true}).click()
    const edit=page.getByRole('dialog',{name:'编辑物品',exact:true})
    await expect(edit.getByLabel('物品名称',{exact:true})).toHaveValue('燕麦片')
    await expect(edit.getByLabel('规格（选填）',{exact:true})).toHaveValue('500g')
    await expect(edit.getByRole('radio')).toHaveCount(0)
    await expect(edit.locator('..')).not.toHaveClass(/finance-dialog-enter/)
    await page.screenshot({path:info.outputPath('item-edit.png'),animations:'disabled'})
    await edit.getByRole('button',{name:'取消',exact:true}).click()
    await page.getByRole('button',{name:'关闭燕麦片',exact:true}).click()
    await page.getByRole('button',{name:'物品更多操作',exact:true}).click()
    await page.getByRole('menuitem',{name:'管理分类',exact:true}).click()
    await page.getByRole('button',{name:'展开分类 食品',exact:true}).click()
    await page.screenshot({path:info.outputPath('category-manager.png'),animations:'disabled'})
    await page.getByRole('button',{name:'编辑分类 食品',exact:true}).click()
    const category=page.getByRole('dialog',{name:'编辑分类',exact:true})
    await expect(category.getByLabel('上级分类',{exact:true})).toBeDisabled()
    await expect(category.locator('..')).not.toHaveClass(/finance-dialog-enter/)
    await page.screenshot({path:info.outputPath('category-edit.png'),animations:'disabled'})
    await category.getByRole('button',{name:'取消',exact:true}).click()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    expect(control.errors).toEqual([])
  })
}

test('药箱加入待买、补货移出和物品到期提醒开关', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  const { requests, errors } = await fixture(page)
  const views = page.getByRole('navigation', { name: '物品视图' })
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expect(page.getByRole('region', { name: '今日待办' })).toBeVisible()
  await fits()
  await page.getByRole('button', { name: '稍后提醒' }).click()
  await expect(page.getByRole('region', { name: '今日待办' })).toHaveCount(0)
  await views.getByRole('button', { name: '药箱 1' }).click()
  await expect(page.locator('.inventory-row-button')).toHaveCount(1)
  await page.getByRole('button', { name: '查看 纱布' }).click()
  const dialog = page.getByRole('dialog', { name: '纱布', exact: true })
  await dialog.getByRole('button', { name: '加入待买' }).click()
  await expect(dialog.getByRole('button', { name: '移出待买' })).toBeEnabled()
  await dialog.getByRole('button', { name: '关闭纱布' }).click()
  await views.getByRole('button', { name: '待买清单 1' }).click()
  await page.getByRole('button', { name: '已买补货' }).click()
  await expect(page.getByRole('radio', { name: '有', exact: true })).toBeChecked()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(views.getByRole('button', { name: '待买清单 0' })).toBeVisible()
  await expect(page.locator('.inventory-row-button')).toHaveCount(0)
  expect(requests.map(r => r.body)).toMatchObject([{ need_restock: true }, { status: 'have' }])
  await fits()
  let enabled = true
  await page.route('**/api/v1/notifications/settings', async route => {
    if (route.request().method() === 'PUT') enabled = route.request().postDataJSON().notify_inventory_expiry
    await route.fulfill({ json: { code: 0, data: { enabled: true, notify_inventory_expiry: enabled } } })
  })
  await page.goto('/#/settings')
  await page.getByRole('button', { name: '通知设置', exact: true }).click()
  const toggle = page.getByRole('switch', { name: '物品到期提醒' })
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await page.getByRole('button', { name: '保存设置', exact: true }).click()
  await expect.poll(() => enabled).toBe(false)
  expect(errors).toEqual([])
})

test('首页可选物品待办与物品页共享稍后提醒', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { errors } = await fixture(page)
  await page.goto('/#/')
  await openHomeCanvas(page)
  await page.getByRole('button', { name: '添加小组件', exact: true }).click()
  const gallery = page.getByRole('dialog', { name: '组件画廊' })
  await gallery.getByRole('button', { name: '预览物品待办', exact: true }).click()
  await gallery.getByRole('button', { name: '添加到首页', exact: true }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '完成编辑', exact: true }).click()
  await expect(page.getByRole('toolbar', { name: '首页布局编辑' })).toHaveCount(0)
  const card = page.getByRole('article', { name: '物品待办', exact: true })
  await expect(card).toContainText('牛奶')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await card.getByRole('button', { name: '稍后提醒' }).click()
  await card.getByRole('button', { name: '暂无临期或待买物品 · 去物品' }).click()
  await expect(page.getByRole('navigation', { name: '物品视图' })).toBeVisible()
  await expect(page.getByRole('button', { name: '查看 牛奶' })).toBeVisible()
  await expect(page.getByRole('region', { name: '今日待办' })).toHaveCount(0)
  expect(errors).toEqual([])
})

for (const width of [320, 390]) {
  test(`精细批次：条码转补货、开封天数与归零 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 })
    const { requests, errors } = await fixture(page)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('添加物品').click()
    await page.getByLabel('条码（选填）').fill('00123456')
    await page.getByLabel('数量（选填）').fill('1.123')
    await page.getByLabel('物品名称').fill('测试商品')
    await button('保存').click()
    await expect(page.getByText('数量最多保留两位小数')).toBeVisible()
    await page.getByLabel('数量（选填）').fill('1')
    await page.getByLabel('单位（选填）').fill('盒')
    await page.getByLabel('开封日期（选填）').fill('2024-01-01')
    await expect(page.locator('#inventory-editor')).toContainText('已有相同条码')
    await button('给「牛奶」补一批').click()
    await expect(page.getByLabel('数量（选填）')).toHaveValue('1')
    await button('保存').click()
    await button('查看 牛奶').click()
    const detail = page.getByRole('dialog', { name: '牛奶', exact: true })
    await expect(detail).toContainText(/已开封 \d+ 天/)
    await expect(detail).toContainText('1 盒')
    await button('+1').click()
    await expect(detail).toContainText('2 盒')
    await button('-1').click()
    await expect(detail).toContainText('1 盒')
    await button('-1').click()
    await expect(button('-1')).toHaveCount(0)
    await expect(button('加入待买')).toBeEnabled()
    expect(requests[requests.length - 1]?.body).toMatchObject({ status:'none', quantity:null, unit:'盒', opened_on:'2024-01-01', version:3 })
    expect(await detail.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(errors).toEqual([])
  })
}

test('精细批次：识别失败保手填，成功核对后手动保存', async ({ page }) => {
  await page.setViewportSize({ width:320, height:780 })
  const { requests, errors } = await fixture(page)
  await page.route('**/api/v1/ai/providers', route => route.fulfill({ json: { code:0, data:[
    { id:'test', name:'测试模型', model:'fixture', base_url:'https://example.invalid', provider_type:'openai_compatible', enabled:true, updated_at:'2026-10-01T00:00:00Z' },
  ] } }))
  let count = 0
  await page.route('**/api/v1/ai/inventory/recognize', route => {
    expect(route.request().postDataJSON()).toEqual({ provider_id:'test', expected_provider_updated_at:'2026-10-01T00:00:00Z', text:'酸奶包装' })
    if (!count++) return route.fulfill({ status:422, json:{ message:'请重新输入' } })
    return route.fulfill({ json:{ code:0, data:{ name:'酸奶', spec:'100g', barcode:'009', category_id:'dairy', quantity:1.5,
      unit:'盒', location:'冷藏', expires_on:'2027-09-09', opened_on:'2026-01-01', warnings:['核对日期'] } } })
  })
  await page.getByRole('button',{name:'添加物品',exact:true}).click()
  const name = page.getByLabel('物品名称')
  await name.fill('手填内容')
  await page.getByText('拍照 / 扫码 / 文字识别').click()
  await page.getByLabel(/包装文字/).fill('酸奶包装')
  const start = page.getByRole('button',{name:'开始识别'})
  await start.click()
  await expect(page.getByText(/识别失败，已保留/)).toBeVisible()
  await expect(name).toHaveValue('手填内容')
  await start.click()
  await expect(page.getByText('核对日期')).toBeVisible()
  await expect(name).toHaveValue('酸奶')
  expect(requests).toHaveLength(0)
  expect(await page.locator('#inventory-editor').evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await name.fill('原味酸奶')
  await page.getByRole('button',{name:'保存',exact:true}).click()
  await expect(page.getByRole('button',{name:'查看 原味酸奶'})).toBeVisible()
  expect(requests[0]?.body).toMatchObject({ name:'原味酸奶',spec:'100g',barcode:'009',category_id:'dairy',
    batch:{ quantity:1.5,unit:'盒',location:'冷藏',expires_on:'2027-09-09',opened_on:'2026-01-01' } })
  expect(errors).toEqual([])
})

test('精细批次：图片校验、原生读码与识别草稿转补批', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'BarcodeDetector', { value: class {
      async detect() { return [{ rawValue:'00123456' }] }
    } })
  })
  const { requests, errors } = await fixture(page)
  await page.route('**/api/v1/ai/providers', route => route.fulfill({ json:{ code:0, data:[
    { id:'image',name:'识图',model:'fixture',base_url:'https://example.invalid',provider_type:'openai_compatible',enabled:true,updated_at:'2026-10-01T00:00:00Z' },
  ] } }))
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL())
  await page.route('**/api/v1/ai/inventory/recognize', route => {
    expect(route.request().postDataJSON()).toEqual({ provider_id:'image', expected_provider_updated_at:'2026-10-01T00:00:00Z', image_data_url:png })
    return route.fulfill({ json:{ code:0, data:{ name:'纯牛奶', matched_item_id:'milk', match_reason:'barcode',
      quantity:3, unit:'瓶', location:'柜子', expires_on:'2027-01-01', opened_on:'2026-01-01', warnings:[] } } })
  })
  const button = (name:string) => page.getByRole('button',{name,exact:true})
  await button('添加物品').click()
  await page.getByText('拍照 / 扫码 / 文字识别').click()
  const camera = page.locator('input[capture="environment"]')
  await camera.setInputFiles({ name:'test.gif', mimeType:'image/gif', buffer:Buffer.from('gif') })
  await expect(page.getByText('请选择 JPEG 或 PNG 图片')).toBeVisible()
  await camera.setInputFiles({ name:'test.png', mimeType:'image/png', buffer:Buffer.alloc(4194305) })
  await expect(page.getByText('原图不能超过 4 MiB')).toBeVisible()
  await camera.setInputFiles({ name:'test.png', mimeType:'image/png', buffer:Buffer.from(png.split(',')[1]!, 'base64') })
  await expect(page.getByLabel('条码（选填）')).toHaveValue('00123456')
  await button('开始识别').click()
  await expect(page.getByLabel('物品名称')).toHaveValue('纯牛奶')
  await button('给「牛奶」补一批').click()
  expect(requests).toHaveLength(0)
  await button('保存').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(requests[0]?.body).toMatchObject({ quantity:3, unit:'瓶', location:'柜子', expires_on:'2027-01-01', opened_on:'2026-01-01' })
  expect(errors).toEqual([])
})
