// Run both production builds in a fresh browser context, with no live ledger or HTTP server.
import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, extname, join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { sampleData } from './fixture.mjs'

const require = createRequire(new URL('../../web/package.json', import.meta.url))
export const { chromium, firefox, webkit } = require('@playwright/test')
export const origin = 'https://ledger-probe.invalid'
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.otf': 'font/otf', '.ttf': 'font/ttf',
}

function synthetic(url, method) {
  const path = url.pathname.slice('/api/v1'.length)
  if (method === 'POST' && ['/auth/login', '/auth/refresh'].includes(path)) {
    return { access_token: 'sample', refresh_token: 'sample', expires_in: 3600 }
  }
  if (method !== 'GET') return
  if (path === '/auth/status') return { initialized: true }
  if (path === '/auth/profile') return { id: 928, username: '演示', nickname: '', avatar: '', bio: '' }
  if (path === '/debt/summary') return { total_debt: 0, total_paid: 0, total_principal: 0, progress: 0, active_loans: 0 }
  if (path === '/lendings/summary') return { total_receivable: 0, total_payable: 0, net_lending: 0, active_lend_count: 0, active_borrow_count: 0 }
  if (['/reminders', '/ai/reports'].includes(path)) return []
  return sampleData(url)
}

// Only opt-in warmup can fetch the default Flutter fonts. No user input or request headers are forwarded.
async function cachedFont(dir, url, prepare) {
  const cache = join(dir, 'fonts')
  const path = join(cache, basename(url.pathname))
  try { return await readFile(path) } catch (e) {
    if (e.code !== 'ENOENT' || !prepare) throw e
  }
  await mkdir(cache, { recursive: true })
  const { stdout } = await promisify(execFile)('curl', [
    '-q', '-fsS', '--max-time', '20', '--retry', '2', url.origin + url.pathname,
  ], { encoding: 'buffer', maxBuffer: 4 * 1024 * 1024 })
  if (stdout.subarray(0, 4).toString() !== 'wOF2') throw Error('Invalid WOFF2')
  await writeFile(path, stdout)
  return stdout
}

export async function openProbe(browser, dir, variant, width, prepare = false) {
  const context = await browser.newContext({
    serviceWorkers: 'block', locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
    viewport: { width, height: width < 720 ? 844 : 900 }, colorScheme: 'light',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(prepare ? 35000 : 10000)
  await page.clock.setFixedTime(new Date('2026-10-28T15:59:59Z'))
  const root = resolve(dir, variant, variant === 'vue' ? '.' : 'build/web')
  const assets = new Map(), errors = [], reads = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', msg => {
    if (/Failed to load font|RenderFlex overflowed|Another exception was thrown/.test(msg.text())) errors.push(msg.text().slice(0, 100))
  })
  await context.route('**/*', async route => {
    const url = new URL(route.request().url())
    const method = route.request().method()
    try {
      const isFont = url.origin === 'https://fonts.gstatic.com' && /^\/s\/[a-z0-9]+\/v\d+\/[\w.-]+\.woff2$/.test(url.pathname)
      if (url.origin !== origin && !isFont) throw Error('Unexpected origin')
      if (!isFont && url.pathname.startsWith('/api/v1/')) {
        const data = synthetic(url, method)
        if (data === undefined) throw Error('Unmapped API')
        reads.push(url.pathname + url.search)
        return await route.fulfill({ json: { code: 0, data } })
      }
      if (method !== 'GET') throw Error('Unexpected method')
      const file = resolve(root, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)))
      if (!file.startsWith(root + sep)) throw Error('Outside static output')
      const body = isFont ? await cachedFont(dir, url, prepare) : await readFile(file)
      assets.set(url.pathname, body)
      return await route.fulfill({ body, contentType: mime[extname(file)] ?? 'application/octet-stream',
        headers: { 'Access-Control-Allow-Origin': origin } })
    } catch (e) {
      errors.push([method, url.pathname, e.code || e.message].join(' '))
      await route.abort().catch(() => {})
    }
  })
  return { context, page, assets, reads, errors }
}
