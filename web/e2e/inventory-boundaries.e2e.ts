import { expect, test, type Page } from '@playwright/test'
import type { Inventory, InventoryItem, ItemCategory } from '../src/modules/inventory/index'
const password = process.env.LEDGER_WEB_E2E_PASSWORD || 'LedgerWebE2ePass123!'

// Same login flow/default as inventory.e2e.ts. Its helper is not exported;
// importing that spec would register its tests, so keep this permitted file standalone.
async function login(page: Page) {
  const profileResponse = page.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/v1/auth/profile' && response.status() === 200)
  await page.goto('/#/login')
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '解锁', exact: true }).click()
  const [, response] = await Promise.all([expect(page).toHaveURL(/\/#\/$/), profileResponse])
  const profile = (await response.json()).data as { id: number; created_at: string }
  await page.goto('/#/inventory')
  const init = page.getByRole('button', { name: '启用物品管理', exact: true })
  await expect(page.getByRole('button', { name: '添加物品', exact: true })).toBeEnabled()
  if (await init.isVisible()) await init.click()
  await expect(page.getByRole('button', { name: '添加物品', exact: true })).toBeEnabled()
  return `personal-ledger:inventory-pending:v1:${encodeURIComponent(`${profile.id}:${profile.created_at}`)}`
}

const category: ItemCategory = {
  id: '10000000-0000-4000-8000-000000000001', name: '边界测试分类', parent_id: null,
  kind: 'other', appearance: null, sort_order: 0, archived: false, version: 1,
}
const initialSnapshot = (): Inventory => ({ categories: [{ ...category }], items: [] })
const createdItem = (name: string, categoryId: string | null = null): InventoryItem => ({
  id: '20000000-0000-4000-8000-000000000001', name, spec: '', category_id: categoryId,
  appearance: null, archived: false, version: 1,
  barcode: '', need_restock: false, created_at: '2026-10-26T00:00:00Z', updated_at: '2026-10-26T00:00:00Z',
  batches: [{ id: '30000000-0000-4000-8000-000000000001',
    item_id: '20000000-0000-4000-8000-000000000001', location: '', status: 'have',
    expires_on: '', quantity: null, unit: '', opened_on: '', confirmed_on: '2026-10-26', version: 1 }],
})

// Real isolated authentication; every inventory endpoint is mocked. No restore,
// initialize or inventory mutation can reach even the isolated backend.
async function mockInventory(page: Page) {
  const state = { snapshot: initialSnapshot(), initializes: 0 }
  await page.route('https://api.iconify.design/**', route => route.abort())
  await page.route(/\/api\/v1\/inventory(?:\/|$)/, async route => {
    const path = new URL(route.request().url()).pathname
    if (route.request().method() === 'GET' && path === '/api/v1/inventory') {
      return route.fulfill({ json: { code: 0, data: state.snapshot } })
    }
    if (path === '/api/v1/inventory/initialize') {
      state.initializes++
      // A restored initialized=true empty snapshot must not reseed defaults.
      return route.fulfill({ json: { code: 0, data: state.snapshot } })
    }
    return route.fulfill({ status: 501, json: { code: 501, message: 'Unexpected inventory mutation in boundary test' } })
  })
  return state
}

async function pendingValue(page: Page, key: string) {
  return page.evaluate(key => {
    const raw = sessionStorage.getItem(key)
    return raw === null ? null : JSON.parse(raw)
  }, key)
}

test.beforeAll(async ({ request, baseURL }) => {
  const url = new URL(baseURL || 'http://invalid')
  if (process.env.LEDGER_WEB_E2E_ISOLATED !== '1' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.port === '30550') {
    throw Error('Inventory boundaries require an explicitly isolated loopback E2E runner')
  }
  const response = await request.get('/api/v1/auth/status')
  expect(response.ok()).toBeTruthy()
  const status = await response.json()
  if (!status.data?.initialized) {
    expect((await request.post('/api/v1/auth/init', { data: { password } })).ok()).toBeTruthy()
  }
})

test('旧列表加载期间禁止确认，读取完成后原样重放并显示新物品', async ({ page }) => {
  const state = await mockInventory(page)
  const key = await login(page)
  const item = createdItem('延迟读取后的牛奶')
  const pending = { version: 1, kind: 'item', requestId: '40000000-0000-4000-8000-000000000001',
    body: { name: item.name, spec: '', category_id: null, appearance: null,
      batch: { location: '', status: 'have', expires_on: '' } } }
  await page.evaluate(({ key, pending }) => sessionStorage.setItem(key, JSON.stringify(pending)), { key, pending })
  let releaseRead!: () => void
  let readStarted!: () => void
  const readGate = new Promise<void>(resolve => { releaseRead = resolve })
  const started = new Promise<void>(resolve => { readStarted = resolve })
  const staleSnapshot = structuredClone(state.snapshot)
  let posts = 0
  await page.route('**/api/v1/inventory/items', async route => {
    posts++
    expect(route.request().postDataJSON()).toEqual({ ...pending.body, request_id: pending.requestId })
    state.snapshot.items = [item]
    await route.fulfill({ status: 201, json: { code: 0, data: item } })
  })
  await page.route('**/api/v1/inventory', async route => {
    readStarted()
    await readGate
    await route.fulfill({ json: { code: 0, data: staleSnapshot } })
  }, { times: 1 })
  try {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await started
    const confirm = page.getByRole('button', { name: '确认上次保存', exact: true })
    await expect(confirm).toBeVisible()
    await expect(page.getByRole('status').filter({ hasText: '正在加载物品' })).toBeVisible()
    // Regression assertion: confirmation must be disabled while the stale GET is held.
    await expect(confirm).toBeDisabled()
    expect(posts).toBe(0)
    const readFinished = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/v1/inventory' && response.request().method() === 'GET')
    releaseRead()
    await readFinished
    await expect(confirm).toBeEnabled()
    await confirm.click()
    await expect(confirm).toHaveCount(0)
    await expect(page.getByRole('button', { name: `查看 ${item.name}`, exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '添加物品', exact: true })).toBeEnabled()
    expect(posts).toBe(1)
    expect(await pendingValue(page, key)).toBeNull()
  } finally {
    releaseRead()
  }
})

test('保存401且刷新登录401时进入登录页并保留原pending', async ({ page }) => {
  await mockInventory(page)
  const key = await login(page)
  let sent: Record<string, unknown> | null = null
  let refreshes = 0
  await page.route('**/api/v1/inventory/items', async route => {
    sent = route.request().postDataJSON() as Record<string, unknown>
    await route.fulfill({ status: 401, json: { code: 40102, message: 'Access token expired (isolated boundary)' } })
  })
  // Install only after login/bootstrap, so this is the save-triggered refresh.
  await page.route('**/api/v1/auth/refresh', async route => {
    refreshes++
    await route.fulfill({ status: 401, json: { code: 40101, message: 'Refresh token expired (isolated boundary)' } })
  })
  await page.getByRole('button', { name: '添加物品', exact: true }).click()
  await page.getByLabel('物品名称', { exact: true }).fill('登录失效不能丢失的物品')
  await page.getByRole('dialog', { name: '添加物品', exact: true }).getByRole('button', { name: '保存', exact: true }).click()
  await expect.poll(() => refreshes).toBe(1)
  const saved = await pendingValue(page, key)
  expect(saved).toMatchObject({ version: 1, kind: 'item' })
  expect({ ...saved.body, request_id: saved.requestId }).toEqual(sent)
  await expect(page).toHaveURL(/\/#\/login\?reason=expired$/)
  await expect(page.getByLabel('密码', { exact: true })).toBeVisible()
  expect(await pendingValue(page, key)).toEqual(saved)
  expect(refreshes).toBe(1)
})

test('已初始化空集合仍可创建未分类物品及第一个分类', async ({ page }) => {
  const state = await mockInventory(page)
  await login(page)
  state.snapshot = { categories: [], items: [] }
  const item = createdItem('空集合中的第一件物品')
  const firstCategory: ItemCategory = { ...category, name: '空集合中的第一个分类' }
  let itemPosts = 0, categoryPosts = 0
  await page.route('**/api/v1/inventory/items', async route => {
    const body = route.request().postDataJSON()
    expect(body.name).toBe(item.name)
    expect(body.category_id).toBeNull()
    expect(body.request_id).toMatch(/^[a-f\d-]{36}$/i)
    itemPosts++
    state.snapshot.items = [item]
    await route.fulfill({ status: 201, json: { code: 0, data: item } })
  })
  await page.route('**/api/v1/inventory/categories', async route => {
    const body = route.request().postDataJSON()
    expect(body.name).toBe(firstCategory.name)
    expect(body.parent_id).toBeNull()
    expect(body.request_id).toMatch(/^[a-f\d-]{36}$/i)
    categoryPosts++
    state.snapshot.categories = [firstCategory]
    await route.fulfill({ status: 201, json: { code: 0, data: firstCategory } })
  })
  await page.reload()
  await expect(page.getByRole('button', { name: '添加物品', exact: true })).toBeEnabled()
  const addItem = page.getByRole('button', { name: '添加物品', exact: true })
  await expect(addItem).toBeEnabled()
  await addItem.click()
  await page.getByLabel('物品名称', { exact: true }).fill(item.name)
  await page.getByRole('dialog', { name: '添加物品', exact: true }).getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '添加物品', exact: true })).toHaveCount(0)
  // An enabled add button is insufficient if the zero-category empty state hides saved items.
  await expect(page.getByRole('button', { name: `查看 ${item.name}`, exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: `查看 ${item.name}`, exact: true })).toBeVisible()
  expect(state.initializes).toBe(0)
  await page.getByRole('button', { name: '物品更多操作' }).click()
  await page.getByRole('menuitem', { name: '管理分类', exact: true }).click()
  const addCategory = page.getByRole('button', { name: '添加分类', exact: true })
  await expect(addCategory).toBeEnabled()
  await addCategory.click()
  await page.getByLabel('分类名称', { exact: true }).fill(firstCategory.name)
  await page.getByRole('dialog', { name: '添加分类', exact: true }).getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '添加分类', exact: true })).toHaveCount(0)
  await expect(page.locator('.category-row').filter({ hasText: firstCategory.name })).toBeVisible()
  await page.reload()
  await expect(page.locator('.category-row').filter({ hasText: firstCategory.name })).toBeVisible()
  await page.getByRole('button', { name: '返回物品', exact: true }).click()
  await expect(page.getByRole('button', { name: `查看 ${item.name}`, exact: true })).toBeVisible()
  expect({ itemPosts, categoryPosts, initializes: state.initializes }).toEqual({ itemPosts: 1, categoryPosts: 1, initializes: 0 })
})


test('确认保存期间错误条重试不发GET，POST成功后仍显示物品和读取错误', async ({ page }) => {
  const state = await mockInventory(page)
  const key = await login(page)
  const item = createdItem('读取失败后确认成功的物品')
  const pending = { version: 1, kind: 'item', requestId: '40000000-0000-4000-8000-000000000004',
    body: { name: item.name, spec: '', category_id: null, appearance: null,
      batch: { location: '', status: 'have', expires_on: '' } } }
  await page.evaluate(({ key, pending }) => sessionStorage.setItem(key, JSON.stringify(pending)), { key, pending })

  let gets = 0, posts = 0, failRead = true
  let releasePost!: () => void
  let postStarted!: () => void
  const postGate = new Promise<void>(resolve => { releasePost = resolve })
  const started = new Promise<void>(resolve => { postStarted = resolve })
  await page.route('**/api/v1/inventory', async route => {
    gets++
    if (failRead) {
      return route.fulfill({ status: 503, json: { code: 503, message: '隔离列表读取失败' } })
    }
    return route.fulfill({ json: { code: 0, data: state.snapshot } })
  })
  await page.route('**/api/v1/inventory/items', async route => {
    posts++
    expect(route.request().postDataJSON()).toEqual({ ...pending.body, request_id: pending.requestId })
    postStarted()
    await postGate
    state.snapshot.items = [item]
    await route.fulfill({ status: 201, json: { code: 0, data: item } })
  })
  try {
    await page.reload()
    const readError = page.getByRole('alert').filter({ hasText: '隔离列表读取失败' })
    const retry = readError.getByRole('button', { name: '重试', exact: true })
    const confirm = page.getByRole('button', { name: '确认上次保存', exact: true })
    await expect(readError).toBeVisible()
    await expect(confirm).toBeEnabled()
    expect(gets).toBe(1)
    await confirm.click()
    await started
    await expect(confirm).toBeDisabled()
    await retry.click()
    // Wait for the click's Vue update/browser rendering, without releasing the POST.
    // An unguarded load clears the error synchronously and dispatches another GET.
    await page.evaluate(() => new Promise<void>(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    expect(gets, 'The error retry must not issue a GET while confirmation is pending').toBe(1)
    await expect(readError).toBeVisible()
    await expect(confirm).toBeDisabled()
    expect(await pendingValue(page, key)).toEqual(pending)

    releasePost()
    await expect(confirm).toHaveCount(0)
    // Even when the post-write invalidation refetch fails, the confirmed POST
    // item itself remains visible alongside the failed full-list read error.
    await expect(page.getByRole('button', { name: `查看 ${item.name}`, exact: true })).toBeVisible()
    await expect(readError).toBeVisible()
    expect(await pendingValue(page, key)).toBeNull()
    expect({ gets, posts }).toEqual({ gets: 2, posts: 1 })

    // Once saving finishes, an explicit retry may refresh and clear the old error.
    failRead = false
    await retry.click()
    await expect(readError).toHaveCount(0)
    await expect(page.getByRole('button', { name: '添加物品', exact: true })).toBeEnabled()
    await expect(page.getByRole('button', { name: `查看 ${item.name}`, exact: true })).toBeVisible()
    expect({ gets, posts }).toEqual({ gets: 3, posts: 1 })
  } finally {
    releasePost()
  }
})
