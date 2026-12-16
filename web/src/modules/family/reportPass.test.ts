import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { bindSessionPort } from '@/platform/session/port'
import { currentQueryIdentity } from '@/platform/query'
import { reportOrigin } from './reportAccess'
import { managePass, viewReport } from './reportPass'

const pass = 'a'.repeat(43)
const target = { id: 'm-1', month: '2026-12', name: '甲' }
const report = { name: '甲', month: target.month, expense_total: 0.29, count: 1,
  categories: [{ name: '餐饮', amount: 0.29, count: 1 }] }
const session = { userId: 3, sessionGeneration: 1, accessToken: 'synthetic', refresh: vi.fn(), clearSession: vi.fn(), onExpired: vi.fn() }
const transport = vi.fn()
const signal = new AbortController().signal
function reply(data: unknown, status = 200) {
  return new Response(JSON.stringify({ code: 0, data }), { status })
}

beforeEach(() => {
  vi.clearAllMocks()
  bindSessionPort(session)
  vi.stubGlobal('location', new URL('https://ledger.invalid/login'))
  vi.stubGlobal('document', { hidden: false })
  vi.stubGlobal('fetch', transport)
})
afterEach(() => vi.unstubAllGlobals())

it('omits credentials even with a bearer interceptor and strips unrelated data', async () => {
  transport.mockResolvedValueOnce(reply({ ...report, notes: 'private' }))
  expect(await viewReport(currentQueryIdentity(), signal, pass)).toEqual(report)
  const req: Request = transport.mock.calls[0][0]
  expect(req.url).toBe(location.origin + currentQueryIdentity().apiBase + '/family/shared-report')
  expect(req.credentials).toBe('omit')
  expect(req.redirect).toBe('error')
  expect(req.cache).toBe('no-store')
  expect(req.headers.has('Authorization')).toBe(false)
  expect(req.headers.has('X-CSRF-Token')).toBe(false)
  expect(await req.json()).toEqual({ pass })
})

it.each([false, true])('never refreshes, logs out or replays on 401 (owner %s)', async owner => {
  transport.mockResolvedValueOnce(reply(report, 401))
  const identity = currentQueryIdentity()
  await expect(owner ? managePass(identity, signal, target, false) : viewReport(identity, signal, pass)).rejects.toThrow()
  expect(transport).toHaveBeenCalledTimes(1)
  expect(session.refresh).not.toHaveBeenCalled()
  expect(session.clearSession).not.toHaveBeenCalled()
})

it('issues for the selected month and revokes independently with no body', async () => {
  transport.mockResolvedValueOnce(reply({ pass, expires_at: new Date(Date.now() + 600000).toISOString() }))
    .mockResolvedValueOnce(reply({ revoked: true }))
  const identity = currentQueryIdentity()
  expect(await managePass(identity, signal, target, false)).toMatchObject({ pass })
  expect(await managePass(identity, signal, target, true)).toBeNull()
  const [issue, revoke] = transport.mock.calls.map(([req]) => req as Request)
  expect(issue.headers.get('Authorization')).toBe('Bearer synthetic')
  expect(await issue.json()).toEqual({ month: target.month })
  expect(revoke.method).toBe('DELETE')
  expect(revoke.body).toBeNull()
  expect(revoke.url).toBe(issue.url)
})

it('blocks insecure origins, changed identities, invalid passes and annual views', async () => {
  const identity = currentQueryIdentity()
  await expect(viewReport(identity, signal, 'bad')).rejects.toThrow()
  await expect(managePass(identity, signal, { ...target, month: '2026' }, false)).rejects.toThrow()
  session.sessionGeneration++
  await expect(managePass(identity, signal, target, false)).rejects.toThrow()
  vi.stubGlobal('location', new URL('http://localhost.example.invalid'))
  expect(reportOrigin()).toBe('')
  await expect(viewReport(currentQueryIdentity(), signal, pass)).rejects.toThrow()
  expect(transport).not.toHaveBeenCalled()
})

it('rejects fractional cents and late responses after backgrounding', async () => {
  transport.mockResolvedValueOnce(reply({ ...report, expense_total: 0.291 }))
  await expect(viewReport(currentQueryIdentity(), signal, pass)).rejects.toThrow()
  transport.mockImplementationOnce(() => {
    vi.stubGlobal('document', { hidden: true })
    return Promise.resolve(reply(report))
  })
  await expect(viewReport(currentQueryIdentity(), signal, pass)).rejects.toThrow()
})

it('does not claim success for unknown revoke outcomes, expired passes or malformed reports', async () => {
  const identity = currentQueryIdentity()
  transport.mockResolvedValueOnce(reply({ revoked: false }))
    .mockResolvedValueOnce(reply({ pass, expires_at: new Date(0).toISOString() }))
    .mockResolvedValueOnce(reply({ ...report, count: 2 }))
  await expect(managePass(identity, signal, target, true)).rejects.toThrow()
  await expect(managePass(identity, signal, target, false)).rejects.toThrow()
  await expect(viewReport(identity, signal, pass)).rejects.toThrow()
})

it('allows development loopback but refuses a substituted API base', async () => {
  vi.stubGlobal('location', new URL('http://127.0.0.1:1234'))
  expect(reportOrigin()).toBe(location.origin)
  await expect(viewReport({ ...currentQueryIdentity(), apiBase: '@other.invalid' }, signal, pass)).rejects.toThrow()
  expect(transport).not.toHaveBeenCalled()
})
