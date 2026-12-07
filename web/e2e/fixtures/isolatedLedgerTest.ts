import { expect, test as base } from '@playwright/test'

// Registered before each test's declared handlers. Anything they do not
// explicitly fulfill falls through here; only Vite assets may reach the server.
export const test = base.extend<{ ledgerNetworkFence: void }>({
  ledgerNetworkFence: [async ({ context }, use, info) => {
    const origin = new URL(process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550').origin
    const blocked: string[] = []
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url())
      const asset = request.method() === 'GET' && !['fetch', 'xhr'].includes(request.resourceType())
        && (['/', '/index.html', '/favicon.svg', '/manifest.json'].includes(url.pathname)
          || ['/src/', '/@vite/', '/@fs/', '/@id/', '/node_modules/', '/assets/'].some(prefix => url.pathname.startsWith(prefix)))
      if (url.origin === origin && asset) return route.fallback()
      blocked.push(`${request.method()} ${url.href}`)
      return route.abort('blockedbyclient')
    })
    await use()
    await info.attach('unhandled-fixture-requests', { contentType: 'application/json', body: JSON.stringify(blocked) })
    expect(blocked).toEqual([])
  }, { auto: true }],
})
