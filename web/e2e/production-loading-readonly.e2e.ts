import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { financeFixture } from './fixtures/financeApp'
import { acceptResourceResponse, buildResourcePath, productionDocumentUrl, routeSources, staticResources, type BuildManifest } from '../scripts/loading-contract.mjs'

const directory = resolve(process.env.LEDGER_WEB_E2E_DIST_DIR || 'dist')
const manifest: BuildManifest = JSON.parse(await readFile(resolve(directory, '.vite/manifest.json'), 'utf8'))
const { base } = JSON.parse(await readFile(resolve(directory, '.vite/loading.json'), 'utf8'))
if (typeof base !== 'string') throw new Error('Missing build base metadata')
const documentUrl = productionDocumentUrl(base, process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:4173')
const routeSourcesInBuild = routeSources(await readFile(resolve('src/router/index.ts'), 'utf8'))
const screens = [
  { path: '/', source: 'src/app/workspace/HomePage.vue', title: /^首页 · \d{4}年(?:[1-9]|1[0-2])月$/, ready: '.widget-grid' },
  { path: '/inventory', source: 'src/modules/inventory/pages/InventoryPage.vue', title: '物品', ready: '.inventory-row-button' },
  { path: '/transactions', source: 'src/modules/transactions/TransactionsPage.vue', title: '账单明细', ready: '.transaction-row' },
  { path: '/statistics', source: 'src/modules/statistics/pages/StatisticsPage.vue', title: '统计分析', ready: '[data-drilldown-day]' },
  { path: '/budgets', source: 'src/modules/budgets/pages/BudgetPage.vue', title: '预算管理', ready: '.budget-edit-button:enabled' },
]
const fileFor = (source: string) => manifest[source]!.file
const routeFiles = new Set(routeSourcesInBuild.filter(name => name !== 'src/app/workspace/WorkspaceLayout.vue').map(name => manifest[name]!.file))
const assets = new Set(Object.values(manifest).flatMap(chunk => [chunk.file, ...(chunk.css || [])]))

async function ready(page: Page, screen: typeof screens[number]) {
  await expect(page.getByRole('heading', { name: screen.title, exact: typeof screen.title === 'string', level: 1 })).toBeVisible()
  await expect(page.locator(screen.ready).first()).toBeVisible()
  await expect(page.locator('.ledger-workspace')).toHaveAttribute('aria-busy', 'false')
}

for (const width of [390, 1440]) {
  for (const scheme of ['light', 'dark'] as const) {
    for (const screen of screens) {
      test(`production cold route and subsequent navigation ${screen.source} ${width} ${scheme}`, async ({ page }, info) => {
        expect(Boolean(process.env.LEDGER_WEB_E2E_DIST_DIR || process.env.LEDGER_WEB_E2E_ISOLATED),
          'Use a production build or LEDGER_WEB_E2E_DIST_DIR on the existing dev origin').toBe(true)
        await page.setViewportSize({ width, height: 900 })
        await page.emulateMedia({ colorScheme: scheme })
        const errors = await financeFixture(page, 'rail', { clock: false })
        await page.addInitScript(() => {
          const longTasks: { startTime: number; duration: number }[] = []
          Object.assign(window, { ledgerLoadingLongTasks: longTasks })
          if (PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
            new PerformanceObserver(list => longTasks.push(...list.getEntries().map(entry => ({
              startTime: entry.startTime, duration: entry.duration,
            })))).observe({ type: 'longtask', buffered: true })
          }
        })
        const requested: string[] = [], failures: string[] = [], received = new Map<string, string>()
        page.on('request', request => {
          const file = buildResourcePath(request.url(), base, documentUrl)
          if (file) requested.push(file)
        })
        page.on('requestfailed', request => failures.push(new URL(request.url()).pathname))
        page.on('response', response => {
          const file = buildResourcePath(response.url(), base, documentUrl)
          if (!file || !assets.has(file) || !/\.(js|css)$/.test(file)) return
          const mime = response.headers()['content-type']?.split(';')[0]?.trim() || ''
          const error = acceptResourceResponse(received, file, response.status(), mime)
          if (error) failures.push(error)
        })
        function requiredResources(source: string) {
          for (const entry of ['index.html', 'src/app/workspace/WorkspaceLayout.vue', source]) {
            for (const file of staticResources(manifest, entry)) {
              if (/\.(js|css)$/.test(file)) expect(received.has(file), `Required resource response: ${file}`).toBe(true)
            }
          }
        }
        await page.goto(`${documentUrl.href}#${screen.path}`)
        await ready(page, screen)
        const coldReadyMs = await page.evaluate(() => performance.now())
        requiredResources(screen.source)
        expect(await page.locator('html').evaluate(el => getComputedStyle(el).colorScheme)).toBe(scheme)
        const coldRoutes = [...new Set(requested.filter(file => routeFiles.has(file)))]
        expect(coldRoutes).toEqual([fileFor(screen.source)])
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

        const next = screens[(screens.indexOf(screen) + 1) % screens.length]!
        const beforeNavigation = requested.length
        const navigationStartedMs = await page.evaluate(() => performance.now())
        await page.evaluate(path => { location.hash = `#${path}` }, next.path)
        await ready(page, next)
        const navigationReadyMs = await page.evaluate(() => performance.now()) - navigationStartedMs
        requiredResources(next.source)
        expect(requested.slice(beforeNavigation)).toContain(fileFor(next.source))
        expect([...new Set(requested.filter(file => routeFiles.has(file)))]).toEqual([fileFor(screen.source), fileFor(next.source)])

        // This is the JS module cache in one document, not the HTTP disk cache.
        const beforeReturn = requested.length
        await page.evaluate(path => { location.hash = `#${path}` }, screen.path)
        await ready(page, screen)
        expect(requested.slice(beforeReturn).filter(file => routeFiles.has(file))).toEqual([])
        expect(failures).toEqual([])
        expect(errors).toEqual([])
        await info.attach('loading-evidence.json', {
          contentType: 'application/json',
          body: JSON.stringify({
            browser: info.project.name, width, scheme, route: screen.path,
            evidence: 'Production assets on the existing origin; API responses are browser fixtures.',
            coldReadyMs, navigationReadyMs, requested,
            browserPerformance: await page.evaluate(() => ({
              longTaskSupported: PerformanceObserver.supportedEntryTypes?.includes('longtask') ?? false,
              longTasks: (window as unknown as { ledgerLoadingLongTasks: { startTime: number; duration: number }[] }).ledgerLoadingLongTasks,
              resources: performance.getEntriesByType('resource').map(entry => ({
                name: new URL(entry.name).pathname, startTime: entry.startTime, duration: entry.duration,
              })),
            })),
          }, null, 2),
        })
      })
    }
  }
}
