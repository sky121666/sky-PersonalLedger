import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { resolveConfig } from 'vite'
import playwright from '../playwright.config.ts'

const root = resolve(import.meta.dirname, '..')
const resolveDemo = (server = {}, preview = false) => resolveConfig(
  { root, configFile: resolve(root, 'vite.config.ts'), envDir: false, server }, 'serve', 'development', 'development', preview,
)

test('the Demo has one live frontend and a same-origin API and uploads proxy', async () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(scripts.dev, 'vite --config vite.config.ts')
  assert.equal(scripts.preview, undefined)
  const { server } = await resolveDemo()
  assert.equal(server.host, '127.0.0.1')
  assert.equal(server.port, 30550)
  assert.equal(server.strictPort, true)
  assert.notEqual(server.hmr, false)
  for (const prefix of ['/api', '/uploads']) {
    assert.equal(server.proxy[prefix].target, 'http://127.0.0.1:30551')
    assert.equal(server.proxy[prefix].changeOrigin, false)
  }
  assert.equal(playwright.webServer, undefined)
  assert.equal(playwright.use.baseURL, process.env.LEDGER_WEB_E2E_BASE_URL || 'http://127.0.0.1:30550')
})

test('Vite rejects CLI overrides and static previews before opening a listener', async () => {
  for (const server of [{ port: 4173 }, { host: '0.0.0.0' }, { strictPort: false }, { hmr: false }]) {
    await assert.rejects(resolveDemo(server), /existing Demo/)
  }
  await assert.rejects(resolveDemo({}, true), /existing Demo/)
})
