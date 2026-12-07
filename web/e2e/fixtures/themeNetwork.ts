import type { Page } from '@playwright/test'

export interface ThemeRequestAudit {
  blocked: string[]
  errors: string[]
  expectedBlocked: number
}
const audits = new WeakMap<Page, ThemeRequestAudit>()
const origin = new URL(process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550').origin

export function themeRequestAudit(page: Page) { return audits.get(page) }

export async function guardThemeRequests(page: Page, reads: readonly string[]) {
  const audit: ThemeRequestAudit = { blocked: [], errors: [], expectedBlocked: 0 }
  audits.set(page, audit)
  page.on('pageerror', error => audit.errors.push(error.message))
  page.context().on('page', child => child.on('pageerror', error => audit.errors.push(error.message)))
  const allowedReads = new Set(reads)
  await page.context().route('**/*', async route => {
    const request = route.request(), url = new URL(request.url())
    const api = /^\/api(?:\/|$)/.test(url.pathname)
    const declaredApi = api && (
      request.method() === 'GET' && allowedReads.has(url.pathname)
      || request.method() === 'POST' && url.pathname === '/api/v1/auth/refresh'
    )
    const asset = !api && request.method() === 'GET' && !['fetch', 'xhr'].includes(request.resourceType())
      && (['/', '/index.html', '/favicon.svg', '/manifest.json'].includes(url.pathname)
        || ['/src/', '/@vite/', '/@fs/', '/@id/', '/node_modules/', '/assets/'].some(prefix => url.pathname.startsWith(prefix)))
    if (url.origin === origin && (declaredApi || asset)) return route.fallback()
    audit.blocked.push(`${request.method()} ${url.href}`)
    return route.abort('blockedbyclient')
  })
  return audit
}

export async function probeUnknownThemeRequests(page: Page) {
  const cases = [
    ['/api/v1/unknown-theme-read', 'GET'],
    ['/api/v1/transactions', 'POST'],
    ['/api/v1/transactions/unknown-theme-write', 'PATCH'],
    ['/api/v1/transactions/unknown-theme-write', 'PUT'],
    ['/api/v1/transactions/unknown-theme-write', 'DELETE'],
    ['/api/v1/auth/refresh', 'GET'],
    ['/api/v2/transactions', 'GET'],
    ['/api', 'GET'],
    ['/unmapped-business-fetch', 'GET'],
    ['/unmapped-business-write', 'POST'],
    ['http://127.0.0.1:30551/api/v1/transactions', 'GET'],
  ] as const
  const results: string[] = []
  for (const [url, method] of cases) {
    results.push(await page.evaluate(async ({ url, method }) => {
      try { await fetch(url, { method }); return 'escaped' }
      catch { return 'blocked' }
    }, { url, method }))
  }
  return results
}
