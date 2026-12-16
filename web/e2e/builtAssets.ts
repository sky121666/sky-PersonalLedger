import { readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import type { BrowserContext, Page } from '@playwright/test'
import { buildResourcePath, isApplicationApi, productionDocumentUrl } from '../scripts/loading-contract.mjs'

// Read-only suites can exercise real production chunks through the existing
// dev-server origin, without starting another server or writing ledger data.
// Install on the same router as the API mocks, before them. Page handlers
// always take precedence over context handlers, regardless of registration order.
export async function installBuiltAssets(routing: Page | BrowserContext) {
  const directory = process.env.LEDGER_WEB_E2E_DIST_DIR
  if (!directory) return
  const root = resolve(directory)
  const index = await readFile(resolve(root, 'index.html'))
  const appUrl = new URL(process.env.LEDGER_WEB_E2E_BASE_URL!)
  const { base } = JSON.parse(await readFile(resolve(root, '.vite/loading.json'), 'utf8'))
  if (typeof base !== 'string') throw new Error('Missing build base metadata')
  const documentUrl = productionDocumentUrl(base, appUrl.href)
  const assetOrigin = new URL(base || './', documentUrl).origin
  const mime: Record<string, string> = {
    js: 'text/javascript', css: 'text/css', html: 'text/html',
    svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon',
    json: 'application/json', webmanifest: 'application/manifest+json'
  }
  await routing.route('**/*', async route => {
    const url = new URL(route.request().url())
    // WebKit sends object URLs for in-memory attachment previews through
    // context routes. Their origin matches the app, but they are not files.
    if (url.protocol === 'blob:') return route.fallback()
    if (url.origin !== appUrl.origin && url.origin !== assetOrigin) return route.fallback()
    // An incomplete fixture must fail instead of reaching the live ledger.
    if (isApplicationApi(url.href, appUrl) || route.request().method() !== 'GET') {
      await route.abort()
      throw new Error(`Unmocked API request in built-asset test: ${url.pathname}`)
    }
    if (url.origin === documentUrl.origin
      && (url.pathname === documentUrl.pathname || url.pathname === `${documentUrl.pathname}index.html`)) {
      return route.fulfill({ body: index, contentType: 'text/html' })
    }
    const file = buildResourcePath(url.href, base, documentUrl)
    if (!file) throw new Error(`Resource outside build base: ${url.pathname}`)
    const path = resolve(root, file)
    if (!path.startsWith(`${root}${sep}`)) throw new Error('Asset outside build directory')
    const body = await readFile(path) // Missing chunks fail the test; no dev fallback.
    return route.fulfill({
      body,
      contentType: mime[path.split('.').pop()!] || 'application/octet-stream',
      headers: { 'Access-Control-Allow-Origin': appUrl.origin }
    })
  })
}
