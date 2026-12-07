import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { financeFixture as installFinanceFixture } from './fixtures/financeApp'
import { openNavigationDisplay } from './fixtures/navigationDisplay'
import { createCompatibilityTransactions } from '../src/test/fixtures/compatibility'

const origin = new URL(process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550').origin
const navigationKey = 'personal-ledger:workspace:%2Fapi%2Fv1:928:navigation'
const reads = new Set([
  '/auth/status', '/auth/profile', '/accounts', '/net-worth', '/categories', '/tags',
  '/templates', '/reminders', '/debt/operations', '/transactions', '/transactions/transaction',
  '/statistics/overview', '/statistics/categories', '/statistics/trend', '/family/members',
  '/family/summary', '/family/statistics', '/budgets', '/budgets/summary', '/debt/capabilities',
  '/debt/plans', '/debt/summary', '/lendings/summary', '/inventory', '/ai/providers', '/ai/reports',
])

test.use({ serviceWorkers: 'block', actionTimeout: 8_000 })

async function installBaseline(page: Page, transactionCount = 1) {
  const requests: { method: string; path: string; time: number; business: boolean }[] = []
  const blocked: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    requests.push({
      method: request.method(), path: `${url.pathname}${url.search}`,
      time: performance.now(), business: url.pathname.startsWith('/api'),
    })
  })
  const errors = await installFinanceFixture(page, 'rail', { clock: false, contextRoutes: true })
  await page.context().route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.replace(/^\/api\/v1/, '')
    const api = /^\/api(?:\/|$)/.test(url.pathname)
    const allowedApi = api && url.pathname.startsWith('/api/v1/')
      && ((request.method() === 'GET' && reads.has(path))
        || (request.method() === 'POST' && path === '/auth/refresh'))
    const allowedAsset = !api && request.method() === 'GET'
      && !['fetch', 'xhr'].includes(request.resourceType())
    if (url.origin !== origin || (!allowedApi && !allowedAsset)) {
      blocked.push(`${request.method()} ${url.href}`)
      await route.abort('blockedbyclient')
      return
    }
    if (transactionCount > 1 && path === '/transactions') {
      const rows = createCompatibilityTransactions(transactionCount)
      const currentPage = Number(url.searchParams.get('page') || 1)
      const pageSize = Number(url.searchParams.get('page_size') || 20)
      await route.fulfill({ json: { code: 0, data: {
        list: rows.slice((currentPage - 1) * pageSize, currentPage * pageSize),
        total: rows.length, page: currentPage, page_size: pageSize,
      } } })
      return
    }
    await route.fallback()
  })
  await page.addInitScript(() => {
    const events: { event: string; uid: number; name: string }[] = []
    const host = window as unknown as Record<string, unknown>
    host.__themeBaselineEvents = events
    host.__VUE_DEVTOOLS_GLOBAL_HOOK__ = {
      enabled: true,
      on() {},
      once() {},
      off() {},
      cleanupBuffer() { return false },
      emit(event: string, ...args: unknown[]) {
        if (event !== 'component:added' && event !== 'component:removed') return
        const instance = args[3] as { type?: { name?: string; __name?: string; __file?: string } } | undefined
        events.push({
          event, uid: Number(args[1]),
          name: instance?.type?.name || instance?.type?.__name || instance?.type?.__file || 'anonymous',
        })
      },
    }
    const longTasks: { startTime: number; duration: number }[] = []
    host.__themeBaselineLongTasks = longTasks
    if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) longTasks.push({ startTime: entry.startTime, duration: entry.duration })
      }).observe({ type: 'longtask', buffered: true })
    }
  })
  return { requests, blocked, errors }
}

async function settle(page: Page) {
  await expect(page.locator('.ledger-workspace')).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('html')).not.toHaveClass(/theme-switching/)
  await expect(page.locator('.finance-dialog-enter-active')).toHaveCount(0)
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}

async function querySnapshot(page: Page, remember = false) {
  return page.evaluate(remember => {
    const app = (document.querySelector('#app') as unknown as {
      __vue_app__: { _context: { provides: Record<string, unknown> } }
    }).__vue_app__
    const client = Object.values(app._context.provides).find(value =>
      value && typeof (value as { getQueryCache?: unknown }).getQueryCache === 'function',
    ) as { getQueryCache(): { getAll(): { queryHash: string; queryKey: unknown; state: { status: string; fetchStatus: string; dataUpdatedAt: number } }[] } }
    if (!client) throw new Error('Vue Query client unavailable; identity evidence cannot be inferred')
    const queries = client.getQueryCache().getAll()
    const host = window as unknown as Record<string, unknown>
    if (remember) host.__themeBaselineQueries = queries
    const previous = host.__themeBaselineQueries as typeof queries | undefined
    return {
      entries: queries.map(query => ({
        hash: query.queryHash, key: query.queryKey, status: query.state.status,
        fetchStatus: query.state.fetchStatus, updatedAt: query.state.dataUpdatedAt,
      })).sort((left, right) => left.hash.localeCompare(right.hash)),
      sameObjects: previous ? previous.length === queries.length && previous.every(query => queries.includes(query)) : null,
    }
  }, remember)
}

async function stateSnapshot(page: Page) {
  return page.evaluate(() => {
    const host = window as unknown as Record<string, unknown>
    return {
      hash: location.hash,
      events: host.__themeBaselineEvents,
      longTasks: host.__themeBaselineLongTasks,
      resources: performance.getEntriesByType('resource').length,
      now: performance.now(),
      navigation: performance.getEntriesByType('navigation').map(entry => entry.toJSON()),
      paint: performance.getEntriesByType('paint').map(entry => entry.toJSON()),
      storage: Object.fromEntries(Object.keys(localStorage).map(key => [key, localStorage.getItem(key)])),
    }
  })
}

function businessMounts(events: unknown) {
  return (events as { event: string; uid: number; name: string }[]).filter(entry =>
    /^(TransactionsPage|TransactionFiltersDialog|TransactionDialog|AppDialog)$/.test(entry.name),
  )
}

async function attach(info: TestInfo, name: string, value: unknown) {
  await mkdir(info.outputDir, { recursive: true })
  const path = info.outputPath(`${name}.json`)
  await writeFile(path, JSON.stringify(value, null, 2))
  await info.attach(name, { contentType: 'application/json', path })
}

test('T0 locked Nuxt UI keeps public customization contracts', async ({}, info) => {
  const packageRoot = 'node_modules/@nuxt/ui'
  const pkg = JSON.parse(await readFile(`${packageRoot}/package.json`, 'utf8'))
  const lock = await readFile('pnpm-lock.yaml', 'utf8')
  expect(pkg.version).toBe('4.12.0')
  expect(lock).toContain("'@nuxt/ui@4.12.0'")
  const contracts = [
    {
      component: 'Modal',
      typeTokens: ['ui?: Modal[', 'content?: Omit<DialogContentProps', 'dismissible?: boolean', 'portal?:', 'body?(', 'footer?(', 'close:prevent'],
      implementationTokens: ['appConfig.ui?.modal', 'props.ui?.content', 'DialogContent', 'DialogPortal'],
    },
    {
      component: 'SelectMenu',
      typeTokens: ['ui?: SelectMenu[', 'searchInput?:', 'valueKey?:', 'virtualize?:', "'item-label'?", "'content-top'?", "'empty'?"],
      implementationTokens: ['appConfig.ui?.selectMenu', 'props.ui?.content', 'ComboboxRoot', 'ComboboxPortal'],
    },
    {
      component: 'Form',
      typeTokens: ['schema?:', 'state?:', 'validate?:', 'loadingAuto?: boolean', 'base?: any', 'errors: FormErrorWithId[]', 'loading: boolean'],
      implementationTokens: ['appConfig.ui?.form', 'props.ui?.base', 'validateSchema', 'setErrors'],
    },
    {
      component: 'Button',
      typeTokens: ['ui?: Button[', 'color?:', 'variant?:', 'size?:', 'loadingAuto?: boolean', 'leading?(', 'trailing?('],
      implementationTokens: ['appConfig.ui?.button', 'props.ui?.base', 'props.disabled || isLoading', 'isLoading.value'],
    },
  ]
  for (const contract of contracts) {
    const types = await readFile(`${packageRoot}/dist/runtime/components/${contract.component}.vue.d.ts`, 'utf8')
    const implementation = await readFile(`${packageRoot}/dist/runtime/components/${contract.component}.vue`, 'utf8')
    for (const token of contract.typeTokens) expect(types, `${contract.component} public type: ${token}`).toContain(token)
    for (const token of contract.implementationTokens) expect(implementation, `${contract.component} implementation: ${token}`).toContain(token)
  }
  await attach(info, 'nuxt-ui-public-contracts', { lockedVersion: pkg.version, contracts })
})

test('T0 supported compatibility samples decode without repairing their source', async ({ page }, info) => {
  test.skip(process.env.LEDGER_WEB_E2E_ISOLATED === '1' || Boolean(process.env.LEDGER_WEB_E2E_DIST_DIR),
    '该用例读取 Vite /src 模块，不在隔离后端或生产产物套件中运行')
  const fixture = await installBaseline(page)
  await page.goto('/#/transactions')
  await expect(page.locator('.transaction-row')).toHaveCount(1)
  const result = await page.evaluate(async () => {
    const samplePath = '/src/test/fixtures/compatibility.ts'
    const preferencesPath = '/src/app/workspace/home/preferences.ts'
    const draftsPath = '/src/modules/transactions/drafts.ts'
    const databasePath = '/src/test/draftDatabase.ts'
    const journalPath = '/src/modules/transactions/transactionWriteJournal.ts'
    const creationPath = '/src/utils/creationWriteJournal.ts'
    const debtPath = '/src/modules/liabilities/debtWriteJournal.ts'
    const inventoryPath = '/src/modules/inventory/pending.ts'
    const netWorthPath = '/src/modules/net-worth/decisionJournal.ts'
    const restorePath = '/src/modules/settings/restoreSession.ts'
    const outcomesPath = '/src/platform/http/restoreResult.ts'
    const appearancePath = '/src/platform/storage/appearancePreferences.ts'
    const repaymentPath = '/src/modules/liabilities/pendingRepayment.ts'
    const samples = await import(samplePath)
    const preferences = await import(preferencesPath)
    const drafts = await import(draftsPath)
    const database = await import(databasePath)
    const transactionJournal = await import(journalPath)
    const creation = await import(creationPath)
    const debt = await import(debtPath)
    const inventory = await import(inventoryPath)
    const netWorth = await import(netWorthPath)
    const restore = await import(restorePath)
    const outcomes = await import(outcomesPath)
    const appearance = await import(appearancePath)
    const repayment = await import(repaymentPath)
    const checks: { id: string; passed: boolean }[] = []
    const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
    const check = (id: string, passed: boolean) => { checks.push({ id, passed }) }
    for (const sample of samples.appearanceCompatibilitySamples) {
      const initial = sample.raw === null ? { theme: 'dark' } : { theme: 'dark', [appearance.APPEARANCE_KEY]: sample.raw }
      const memory = samples.createCompatibilityStorage(initial)
      const before = [...memory.values]
      const decoded = appearance.readAppearancePreferences(memory.storage)
      check(`appearance:${sample.id}`, decoded.status === sample.status && same([...memory.values], before)
        && (sample.id !== 'unknown-theme' || decoded.preference.themeId === 'historical-unavailable'))
    }
    for (const sample of samples.legacyThemeSamples) {
      const memory = samples.createCompatibilityStorage(sample.raw === null ? {} : { theme: sample.raw })
      const before = [...memory.values]
      const decoded = appearance.readAppearancePreferences(memory.storage)
      check(`legacy-theme:${sample.id}`, decoded.status === 'missing'
        && decoded.preference.mode === sample.resolved && same([...memory.values], before))
    }
    for (const partition of ['navigation', 'home']) {
      const key = preferences.createPreferenceKey(samples.compatibilityOwner, partition)
      for (const sample of samples.workspaceCompatibilitySamples) {
        const memory = samples.createCompatibilityStorage(sample.raw === null ? {} : { [key]: sample.raw })
        const before = [...memory.values]
        const decoded = preferences.readPreferences(memory.storage, samples.compatibilityOwner, partition)
        check(`${partition}:${sample.id}`, decoded.status === sample.status && same([...memory.values], before))
      }
      const sample = partition === 'home' ? samples.workspaceHomeSample : samples.workspaceNavigationSample
      const raw = JSON.stringify(sample)
      const memory = samples.createCompatibilityStorage({ [key]: raw })
      const decoded = preferences.readPreferences(memory.storage, samples.compatibilityOwner, partition)
      check(`${partition}:valid`, decoded.status === 'valid' && same(decoded.envelope, sample) && memory.storage.getItem(key) === raw)
    }
    const draftSamples = samples.createTransactionDraftSamples()
    for (const format of ['legacyBlob', 'persistedBytes']) {
      const memory = database.memoryDraftDatabase()
      const key = '%2Fapi%2Fv1:928:draft:edit:transaction'
      const source = draftSamples[format]
      memory.records.set(key, source)
      const repository = drafts.createDraftRepository(928, memory.database)
      const decoded = await repository.read('transaction')
      check(`draft:${format}`, decoded.editVersion === source.editVersion
        && decoded.originalImages === source.originalImages && same(decoded.form, source.form)
        && same([...new Uint8Array(await decoded.files[0].blob.arrayBuffer())], samples.compatibilityAttachmentBytes)
        && memory.records.get(key) === source)
      for (const invalid of [
        { ...source, version: 99 },
        { ...source, userId: 929 },
        { ...source, apiBase: '/other-api' },
        { ...source, targetId: 'other-transaction' },
      ]) {
        memory.records.set(key, invalid)
        let rejected = false
        try { await repository.read('transaction') } catch { rejected = true }
        check(`draft:${format}:protected-${checks.length}`, rejected && memory.records.get(key) === invalid)
      }
    }
    const pending = samples.pendingCompatibilitySamples
    const pendingDatabase = database.memoryDraftDatabase()
    const pendingSource = structuredClone(pending.transaction)
    pendingDatabase.records.set('%2Fapi%2Fv1:928:write', pendingSource)
    const pendingRepository = drafts.createDraftRepository(928, pendingDatabase.database)
    const durable = await pendingRepository.journal.read()
    check('pending:transaction-idb', same(durable.payload, pendingSource.payload)
      && durable.key === pendingSource.key && durable.attempt === pendingSource.attempt
      && durable.draftRevision === pendingSource.draftRevision
      && pendingDatabase.records.get('%2Fapi%2Fv1:928:write') === pendingSource)
    const journalCases = [
      {
        id: 'transaction', key: 'personal-ledger:transaction-write:v1:928', record: pending.transactionLegacy,
        read: (storage: Storage) => transactionJournal.createTransactionJournal(928, storage).read(),
      },
      ...['template', 'lending'].map(kind => ({
        id: kind, key: `personal-ledger:${kind}-creation-write:v1:928`, record: pending[kind],
        read: (storage: Storage) => creation.createCreationJournal(928, kind, storage).read(),
      })),
      {
        id: 'debt', key: 'personal-ledger:debt-write:v1:928', record: pending.debt,
        read: (storage: Storage) => debt.createDebtJournal(928, storage).read(),
      },
      {
        id: 'inventory', key: inventory.pendingKey('928:2026-10-28T04:00:00Z'), record: pending.inventory,
        read: (storage: Storage) => inventory.readPending(storage, '928:2026-10-28T04:00:00Z'),
      },
      {
        id: 'net-worth', key: `personal-ledger:net-worth-decision:v1:${encodeURIComponent(pending.netWorth.owner)}`, record: pending.netWorth,
        read: (storage: Storage) => netWorth.createNetWorthDecisionJournal({ ...samples.compatibilityOwner, sessionGeneration: 0 }, storage).read(),
      },
    ]
    for (const item of journalCases) {
      const raw = JSON.stringify(item.record)
      const memory = samples.createCompatibilityStorage({ [item.key]: raw })
      const decoded = item.read(memory.storage)
      check(`pending:${item.id}:valid`, decoded?.payload
        ? same(decoded.payload, item.record.payload) && decoded.key === item.record.key
          && decoded.nonce === item.record.nonce && decoded.attempt === item.record.attempt && memory.storage.getItem(item.key) === raw
        : same(decoded, item.record) && memory.storage.getItem(item.key) === raw)
      const future = JSON.stringify({ ...item.record, version: 99 })
      memory.storage.setItem(item.key, future)
      let rejected = false
      try { item.read(memory.storage) } catch { rejected = true }
      check(`pending:${item.id}:unknown-version`, rejected && memory.storage.getItem(item.key) === future)
    }
    for (const sample of [pending.repayment, pending.ownerlessRepayment]) {
      const key = `personal-ledger:pending-repayment:v1:${sample.kind}:${sample.targetId}`
      const raw = JSON.stringify(sample)
      sessionStorage.setItem(key, raw)
      const decoded = repayment.readPendingRepayment(sample.kind, sample.targetId)
      let ownerAccepted = true
      try { repayment.assertPendingRepaymentOwner(decoded) } catch { ownerAccepted = false }
      check(`pending:repayment:${sample.kind}`, decoded.key === sample.key && decoded.attempt === sample.attempt
        && same(decoded.payload, sample.payload) && ownerAccepted === ('owner' in sample)
        && sessionStorage.getItem(key) === raw)
    }
    for (const sample of samples.restoreCompatibilitySamples) {
      const key = 'personal-ledger:restore:v1:%2Fapi%2Fv1%3A928'
      const raw = JSON.stringify(sample.record)
      const memory = samples.createCompatibilityStorage({ [key]: raw })
      const session = restore.createRestoreSession(memory.storage, '/api/v1:928', {
        send() { throw new Error('Compatibility decoding must not send a restore') },
        check() { throw new Error('Compatibility decoding must not check a server') },
      })
      check(`restore:${sample.id}`, session.pending.value?.id === sample.record.id
        && session.blocked.value === false && memory.storage.getItem(key) === raw)
      session.invalidate()
    }
    for (const sample of samples.restoreOutcomeSamples) {
      check(`restore-outcome:${sample.state}`, same(outcomes.readRestoreResult(sample, samples.compatibilityRequestKey), sample))
    }
    return checks
  })
  await attach(info, 'compatibility-decoders', result)
  expect(result.filter(check => !check.passed)).toEqual([])
  expect(result.length).toBeGreaterThanOrEqual(30)
  expect(fixture.blocked).toEqual([])
  expect(fixture.errors).toEqual([])
})

test('T0 transaction form and query objects survive public theme actions', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const fixture = await installBaseline(page)
  await page.goto('/#/transactions')
  await page.getByRole('button', { name: '查看交易 家庭采购', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '编辑交易', exact: true })
  const remark = dialog.getByLabel('备注', { exact: true })
  await remark.fill('T0 未保存的原编辑状态')
  await remark.focus()
  await settle(page)
  await expect.poll(async () => (await querySnapshot(page)).entries.every(entry => entry.fetchStatus === 'idle')).toBe(true)
  const before = await stateSnapshot(page)
  const queriesBefore = await querySnapshot(page, true)
  const handle = await remark.elementHandle()
  const requestStart = fixture.requests.length
  const rounds: unknown[] = []
  for (const mode of ['dark', 'light']) {
    const start = performance.now()
    await page.evaluate(async mode => {
      const app = (document.querySelector('#app') as unknown as {
        __vue_app__: { _context: { provides: Record<PropertyKey, unknown> } }
      }).__vue_app__
      const provides = app._context.provides
      const pinia = Reflect.ownKeys(provides).map(key => provides[key]).find(value =>
        value && (value as { _s?: unknown })._s instanceof Map,
      ) as { _s: Map<string, { setPreference(mode: string): unknown }> }
      const theme = pinia?._s.get('theme')
      if (!theme) throw new Error('Public theme store action unavailable')
      await theme.setPreference(mode)
    }, mode)
    await expect.poll(() => remark.evaluate(element => getComputedStyle(element).colorScheme)).toBe(mode)
    await expect(remark).toHaveValue('T0 未保存的原编辑状态')
    await expect(remark).toBeFocused()
    expect(await remark.evaluate((element, original) => element === original, handle)).toBe(true)
    await settle(page)
    const after = await stateSnapshot(page)
    const queriesAfter = await querySnapshot(page)
    expect(businessMounts(after.events)).toEqual(businessMounts(before.events))
    expect(queriesAfter.entries).toEqual(queriesBefore.entries)
    expect(queriesAfter.sameObjects).toBe(true)
    expect(after.hash).toBe(before.hash)
    rounds.push({ mode, wallMs: performance.now() - start, state: after, queries: queriesAfter })
  }
  expect(fixture.requests.slice(requestStart).filter(request => request.business)).toEqual([])
  await page.screenshot({ path: info.outputPath('transaction-retained.png') })
  await attach(info, 'transaction-theme-characterization', { before, queriesBefore, rounds, requests: fixture.requests })
  expect(fixture.blocked).toEqual([])
  expect(fixture.errors).toEqual([])
})

for (const width of [390, 1440]) {
  test(`T0 representative runtime characterization ${width}`, async ({ page }, info) => {
    test.skip(process.env.LEDGER_WEB_E2E_ISOLATED === '1' || Boolean(process.env.LEDGER_WEB_E2E_DIST_DIR),
      '该用例依赖 Vite 开发态 Vue Devtools 组件事件，不在生产产物套件中运行')
    test.setTimeout(90_000)
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    const fixture = await installBaseline(page)
    const measurements: unknown[] = []
    async function measure(name: string, action: () => Promise<void>) {
      const start = performance.now()
      const requestStart = fixture.requests.length
      const before = await stateSnapshot(page)
      await action()
      await settle(page)
      const after = await stateSnapshot(page)
      const requests = fixture.requests.slice(requestStart)
      measurements.push({
        name, wallMs: performance.now() - start,
        pageMs: after.now - before.now, businessRequests: requests.filter(request => request.business),
        resourceRequests: requests.filter(request => !request.business).length,
        before, after, queries: await querySnapshot(page),
      })
    }
    const coldStart = performance.now()
    await page.goto('/#/transactions')
    await expect(page.locator('.transaction-row')).toHaveCount(1)
    await settle(page)
    await expect.poll(async () => (await querySnapshot(page)).entries.every(entry => entry.fetchStatus === 'idle')).toBe(true)
    const cold = await stateSnapshot(page)
    measurements.push({ name: 'cold', wallMs: performance.now() - coldStart, requests: [...fixture.requests], state: cold, queries: await querySnapshot(page) })
    await attach(info, 'cold-baseline', measurements)
    for (let cycle = 1; cycle <= 2; cycle++) {
      await measure(`navigate-budgets-${cycle}`, async () => {
        await page.getByRole('navigation', { name: '主导航', exact: true }).getByRole('button', { name: '预算', exact: true }).click()
        await expect(page.getByRole('heading', { name: '预算管理', exact: true, level: 1 })).toBeVisible()
        await expect(page.locator('.budget-edit-button').first()).toBeVisible()
      })
      await measure(`navigate-transactions-${cycle}`, async () => {
        await page.getByRole('navigation', { name: '主导航', exact: true }).getByRole('button', { name: '明细', exact: true }).click()
        await expect(page.locator('.transaction-row')).toHaveCount(1)
      })
    }
    await measure('open-filter', async () => {
      await page.getByRole('button', { name: '筛选明细', exact: true }).click()
      await expect(page.getByRole('dialog', { name: '筛选明细', exact: true })).toBeVisible()
    })
    const filter = page.getByRole('dialog', { name: '筛选明细', exact: true })
    const field = filter.getByLabel('开始日期', { exact: true })
    await field.fill('2026-10-01')
    await field.focus()
    await page.evaluate(() => {
      const host = window as unknown as Record<string, unknown>
      host.__themeBaselineDialog = document.querySelector('[role=dialog]')
      host.__themeBaselineField = document.activeElement
      host.__themeBaselineFrame = document.querySelector('.finance-frame')
    })
    const queriesBefore = await querySnapshot(page, true)
    const stateBefore = await stateSnapshot(page)
    const requestsBefore = fixture.requests.length
    for (const scheme of ['dark', 'light'] as const) {
      await measure(`system-theme-${scheme}`, async () => {
        await page.emulateMedia({ colorScheme: scheme })
        await expect.poll(() => field.evaluate(element => getComputedStyle(element).colorScheme)).toBe(scheme)
        await expect(field).toHaveValue('2026-10-01')
        await expect(field).toBeFocused()
      })
      const queriesAfter = await querySnapshot(page)
      expect(queriesAfter.entries).toEqual(queriesBefore.entries)
      expect(queriesAfter.sameObjects).toBe(true)
      expect(await page.evaluate(() => {
        const host = window as unknown as Record<string, unknown>
        return {
          dialog: host.__themeBaselineDialog === document.querySelector('[role=dialog]'),
          field: host.__themeBaselineField === document.activeElement,
          frame: host.__themeBaselineFrame === document.querySelector('.finance-frame'),
        }
      })).toEqual({ dialog: true, field: true, frame: true })
      const stateAfter = await stateSnapshot(page)
      expect(businessMounts(stateAfter.events)).toEqual(businessMounts(stateBefore.events))
      expect(stateAfter.storage).toEqual(stateBefore.storage)
      expect(stateAfter.hash).toBe(stateBefore.hash)
      await page.screenshot({ path: info.outputPath(`filter-${scheme}.png`) })
    }
    expect(fixture.requests.slice(requestsBefore).filter(request => request.business)).toEqual([])
    await page.keyboard.press('Escape')
    await expect(filter).toHaveCount(0)
    await expect(page.getByRole('button', { name: '筛选明细', exact: true })).toBeFocused()
    const storedNavigation = await page.evaluate(key => localStorage.getItem(key), navigationKey)
    const navigationRequests = fixture.requests.length
    const editor = await openNavigationDisplay(page)
    const reorderBefore = await stateSnapshot(page)
    await measure('navigation-reorder-draft', async () => {
      await editor.getByRole('button', { name: '下移明细', exact: true }).press('Enter')
      await expect(editor.getByRole('button', { name: '下移明细', exact: true })).toBeFocused()
    })
    expect(await page.evaluate(key => localStorage.getItem(key), navigationKey)).toBe(storedNavigation)
    await editor.getByRole('button', { name: '取消', exact: true }).click()
    expect(await page.evaluate(key => localStorage.getItem(key), navigationKey)).toBe(storedNavigation)
    expect(fixture.requests.slice(navigationRequests).filter(request => request.business)).toEqual([])
    await attach(info, 'runtime-baseline', {
      browser: info.project.name, width, repeat: info.repeatEachIndex, measurements,
      reorderBefore, final: await stateSnapshot(page), requests: fixture.requests,
      blocked: fixture.blocked, errors: fixture.errors,
    })
    expect((cold.events as unknown[]).length).toBeGreaterThan(0)
    expect(fixture.blocked).toEqual([])
    expect(fixture.errors).toEqual([])
  })
}

test('T0 long list requests ten fixture pages', async ({ page }, info) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const fixture = await installBaseline(page, 200)
  const start = performance.now()
  await page.goto('/#/transactions')
  await expect(page.locator('.transaction-row')).toHaveCount(20)
  const pages: unknown[] = []
  for (let count = 40; count <= 200; count += 20) {
    const before = performance.now()
    const requestStart = fixture.requests.length
    await page.getByRole('button', { name: '点击加载更多', exact: true }).click()
    await expect(page.locator('.transaction-row')).toHaveCount(count)
    await settle(page)
    pages.push({ count, wallMs: performance.now() - before, requests: fixture.requests.slice(requestStart) })
  }
  const queriesBefore = await querySnapshot(page, true)
  const eventsBefore = (await stateSnapshot(page)).events
  const requestStart = fixture.requests.length
  const themeStart = performance.now()
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveClass(/dark/)
  await settle(page)
  const queriesAfter = await querySnapshot(page)
  expect(queriesAfter).toEqual({ ...queriesBefore, sameObjects: true })
  expect(businessMounts((await stateSnapshot(page)).events)).toEqual(businessMounts(eventsBefore))
  expect(fixture.requests.slice(requestStart).filter(request => request.business)).toEqual([])
  await attach(info, 'long-list-baseline', {
    elapsedMs: performance.now() - start, pages, themeMs: performance.now() - themeStart,
    requests: fixture.requests, state: await stateSnapshot(page),
    queriesBefore, queriesAfter, blocked: fixture.blocked, errors: fixture.errors,
  })
  await page.screenshot({ path: info.outputPath('long-list-dark.png') })
  expect(fixture.requests.filter(request => request.path.startsWith('/api/v1/transactions?'))).toHaveLength(10)
  expect(fixture.blocked).toEqual([])
  expect(fixture.errors).toEqual([])
})

test('T0 unknown requests fail closed', async ({ page }, info) => {
  const fixture = await installBaseline(page)
  await page.goto('/#/transactions')
  await expect(page.locator('.transaction-row')).toHaveCount(1)
  for (const [url, method] of [
    ['/api/v1/unknown-t0-read', 'GET'],
    ['/api/v1/transactions', 'POST'],
    ['/api/v1/transactions/transaction', 'PATCH'],
    ['/api/v1/transactions/transaction', 'PUT'],
    ['/api/v1/transactions/transaction', 'DELETE'],
    ['/api/v1/auth/refresh', 'GET'],
    ['/api/v2/transactions', 'GET'],
    ['/api/v1', 'GET'],
    ['/unlisted-business-fetch', 'GET'],
    ['http://127.0.0.1:30551/api/v1/transactions', 'GET'],
  ]) {
    expect(await page.evaluate(async ({ url, method }) => {
      try { await fetch(url!, { method }); return 'escaped' } catch { return 'blocked' }
    }, { url, method })).toBe('blocked')
  }
  expect(fixture.blocked).toHaveLength(10)
  await attach(info, 'blocked-requests', fixture.blocked)
  expect(fixture.errors).toEqual([])
})
