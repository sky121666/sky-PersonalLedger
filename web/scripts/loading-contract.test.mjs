import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as contract from './loading-contract.mjs'
const { routeSources, staticResources, verifyLoadingGraph } = contract

const routes = ['src/modules/inventory/pages/InventoryPage.vue', 'src/modules/statistics/pages/StatisticsPage.vue']
function fixture() {
  const manifest = {
    'index.html': { file: 'assets/index-12345678.js', isEntry: true, imports: ['shared'], dynamicImports: routes },
    shared: { file: 'assets/shared-12345678.js', css: ['assets/shared-12345678.css'] },
    [routes[0]]: { file: 'assets/InventoryView-12345678.js', imports: ['shared'], isDynamicEntry: true },
    [routes[1]]: { file: 'assets/StatisticsView-12345678.js', imports: ['shared'], isDynamicEntry: true },
  }
  return { manifest, files: new Set(Object.values(manifest).flatMap(chunk => [chunk.file, ...(chunk.css || [])])) }
}

test('shared resources load with the entry while unrelated route resources stay lazy', () => {
  const { manifest, files } = fixture()
  assert.deepEqual([...staticResources(manifest, 'index.html')].sort(),
    ['assets/index-12345678.js', 'assets/shared-12345678.css', 'assets/shared-12345678.js'])
  assert.doesNotThrow(() => verifyLoadingGraph(manifest, routes, files))
})

test('accidental eager route imports fail for both entry and another business route', () => {
  for (const entry of ['index.html', routes[0]]) {
    const { manifest, files } = fixture()
    manifest[entry].imports.push(routes[1])
    assert.throws(() => verifyLoadingGraph(manifest, routes, files), /eagerly loads/)
  }
})

test('missing deferred chunks, missing CSS and mutable asset names fail', () => {
  const { manifest, files } = fixture()
  assert.throws(() => verifyLoadingGraph(manifest, routes, new Set([...files].filter(file => !file.includes('StatisticsView')))), /Missing or invalid/)
  files.delete('assets/shared-12345678.css')
  assert.throws(() => verifyLoadingGraph(manifest, routes, files), /Missing or invalid/)
  const other = fixture()
  other.manifest.shared.file = 'assets/shared.js'
  other.files.add('assets/shared.js')
  assert.throws(() => verifyLoadingGraph(other.manifest, routes, other.files), /fingerprint/)
})

test('route discovery ignores comments, rejects eager view imports and deduplicates aliases', () => {
  const source = `// import('@/views/Fake.vue')
    const routes = [{component: () => import('@/modules/inventory/pages/InventoryPage.vue')},
      {component: () => import('@/modules/inventory/pages/InventoryPage.vue')},
      {component: () => import('@/modules/statistics/pages/StatisticsPage.vue')}]`
  assert.deepEqual(routeSources(source), routes)
  assert.throws(() => routeSources(`import Inventory from '@/modules/inventory/pages/InventoryPage.vue'; ${source}`), /on demand/)
  assert.throws(() => routeSources('// nothing routable'), /No route views/)
})

test('invalid manifest edges and non-lazy route outputs cannot silently pass', () => {
  const { manifest, files } = fixture()
  manifest[routes[0]].dynamicImports = ['missing']
  assert.throws(() => verifyLoadingGraph(manifest, routes, files), /Missing manifest dependency/)
  delete manifest[routes[0]].dynamicImports
  manifest[routes[0]].isDynamicEntry = false
  assert.throws(() => verifyLoadingGraph(manifest, routes, files), /no lazy production entry/)
})

test('module routes and relative imports have the same lazy-loading contract', () => {
  assert.deepEqual(routeSources(`const routes = [
    { component: () => import('../modules/inventory/pages/InventoryPage.vue') },
    { component: () => import('@/modules/statistics/pages/StatisticsPage.vue') }
  ]`), ['src/modules/inventory/pages/InventoryPage.vue', 'src/modules/statistics/pages/StatisticsPage.vue'])
  assert.throws(() => routeSources(`import Inventory from '../modules/inventory/pages/InventoryPage.vue'`), /on demand/)
  assert.throws(() => routeSources(`const path = '@/views/Foo.vue'; const routes = [{ component: () => import(path) }]`), /literal/)
  assert.throws(() => routeSources(`const routes = [{ component: AlreadyImportedPage }]`), /lazy import/)
})

test('top-level dynamic imports cannot masquerade as lazy route declarations', () => {
  const source = `const routes = [{ component: () => import('@/modules/inventory/pages/InventoryPage.vue') }];`
  assert.throws(() => routeSources(source + `import('@/modules/statistics/pages/StatisticsPage.vue')`), /deferred/)
  assert.throws(() => routeSources(source + `const eager = import('@/modules/statistics/pages/StatisticsPage.vue')`), /deferred/)
})

test('orphan lazy entries are not considered reachable routes', () => {
  const { manifest, files } = fixture()
  manifest['index.html'].dynamicImports = []
  assert.throws(() => verifyLoadingGraph(manifest, routes, files), /unreachable/)
})

test('HTML must reference its entry and required styles, including custom base paths', () => {
  const { manifest, files } = fixture()
  const html = `<script type="module" src="/ledger/assets/index-12345678.js"></script>
    <link rel="stylesheet" href="/ledger/assets/shared-12345678.css">`
  files.add('index.html')
  assert.doesNotThrow(() => contract.verifyHtmlEntry(manifest, files, html, '/ledger/'))
  assert.throws(() => contract.verifyHtmlEntry(manifest, new Set([...files].filter(file => file !== 'index.html')), html, '/ledger/'), /index.html/)
  assert.throws(() => contract.verifyHtmlEntry(manifest, files, html.replace('index-12345678.js', 'missing-12345678.js'), '/ledger/'), /HTML resource/)
  assert.throws(() => contract.verifyHtmlEntry(manifest, files, html.split('<link')[0], '/ledger/'), /stylesheet/)
  assert.throws(() => contract.verifyHtmlEntry(manifest, files, '<!-- '+html+' -->', '/ledger/'), /HTML entry/)
  assert.throws(() => contract.verifyHtmlEntry(manifest, files, html.replace('/ledger/assets/index', '/wrong/assets/index'), '/ledger/'), /HTML resource/)
})

test('resource URLs use the recorded build base instead of matching filename suffixes', () => {
  for (const [base, document, reference] of [
    ['/', 'https://app.invalid/', '/assets/app.js'],
    ['/ledger/', 'https://app.invalid/ledger/', '/ledger/assets/app.js'],
    ['./', 'https://app.invalid/nested/', './assets/app.js'],
    ['https://cdn.invalid/ledger/', 'https://app.invalid/', 'https://cdn.invalid/ledger/assets/app.js'],
  ]) {
    assert.equal(contract.buildResourcePath(reference, base, document), 'assets/app.js')
    assert.notEqual(contract.buildResourcePath('/wrong/assets/app.js', base, document), 'assets/app.js')
    assert.equal(contract.buildResourcePath('https://other.invalid/assets/app.js', base, document), null)
  }
  assert.equal(contract.buildResourcePath('/ledger/assets/app.js?rev=1', '/ledger/', 'https://app.invalid/ledger/'), 'assets/app.js')
  assert.equal(contract.buildResourcePath('/ledger/assets/%2e%2e%2foutside.js', '/ledger/', 'https://app.invalid/ledger/'), null)
})

test('document navigation keeps a path base without treating the CDN as the app origin', () => {
  assert.equal(contract.productionDocumentUrl('/ledger/', 'http://127.0.0.1:30550').href, 'http://127.0.0.1:30550/ledger/')
  assert.equal(contract.productionDocumentUrl('./', 'http://127.0.0.1:30550/nested/').href, 'http://127.0.0.1:30550/nested/')
  assert.equal(contract.productionDocumentUrl('https://cdn.invalid/ledger/', 'http://127.0.0.1:30550').href, 'http://127.0.0.1:30550/')
})

test('HTML resolves root, relative and CDN references only within its configured base', () => {
  const { manifest, files } = fixture()
  files.add('index.html')
  for (const base of ['/', '/ledger/', './', 'https://cdn.invalid/ledger/']) {
    const html = `<script type="module" src="${base}assets/index-12345678.js"></script>
      <link rel="stylesheet" href="${base}assets/shared-12345678.css">`
    assert.doesNotThrow(() => contract.verifyHtmlEntry(manifest, files, html, base))
    assert.throws(() => contract.verifyHtmlEntry(manifest, files, html.replace(`${base}assets/index`, '/wrong/assets/index'), base), /HTML resource/)
  }
})

test('304 reuses a validated entity MIME without demanding entity headers again', () => {
  const received = new Map()
  assert.match(contract.acceptResourceResponse(received, 'assets/app.js', 304, ''), /without a validated/)
  assert.equal(contract.acceptResourceResponse(received, 'assets/app.js', 200, 'text/javascript'), null)
  assert.equal(contract.acceptResourceResponse(received, 'assets/app.js', 304, ''), null)
  assert.match(contract.acceptResourceResponse(received, 'assets/style.css', 200, 'text/html'), /MIME/)
  assert.match(contract.acceptResourceResponse(received, 'assets/style.css', 503, 'text/css'), /HTTP 503/)
  assert.equal(contract.acceptResourceResponse(received, 'assets/style.css', 200, 'text/css'), null)
  assert.equal(contract.acceptResourceResponse(received, 'assets/style.css', 304, ''), null)
})

test('CDN paths containing api are distinguished from the application API origin', () => {
  const app = 'http://127.0.0.1:30550'
  assert.equal(contract.isApplicationApi(`${app}/api/v1/accounts`, app), true)
  assert.equal(contract.isApplicationApi('/api/v1/auth/refresh', app), true)
  assert.equal(contract.isApplicationApi(`${app}/assets/app.js`, app), false)
  for (const prefix of ['/api/', '/api/v1/']) {
    assert.equal(contract.isApplicationApi(`https://cdn.invalid${prefix}assets/app.js`, app), false)
  }
})
