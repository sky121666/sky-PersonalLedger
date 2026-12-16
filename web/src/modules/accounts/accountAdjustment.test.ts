// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { bindSessionPort } from '@/platform/session/port'
import { currentQueryIdentity } from '@/platform/query'
import { generatedRequest } from '@/platform/http/generatedRequest'
import { transactionDraftDatabase } from '@/platform/storage/ledgerDatabase'
import { deferred } from '@/test/componentScript'
import { mockAdjustmentDatabase } from './__tests__/adjustmentDatabase'
import { adjustmentIntent } from './accountAdjustment'
import type { Account } from './api'

vi.mock('@/platform/http/generatedRequest', () => ({ generatedRequest: vi.fn() }))
const post = vi.mocked(generatedRequest)
const account = { id: 'cash', current_balance: 1.23, type: 'cash', is_archived: false } as Account
const data = { expected_balance: 1.23, actual_balance: 0, reason: '核对', request_id: crypto.randomUUID() }
const receipt = { code: 0, data: { account_id: 'cash', balance_before: 1.23, balance_after: 0,
  difference: -1.23, log_id: 'receipt' } }
const open = (id = 'cash') => adjustmentIntent({ ...account, id }, currentQueryIdentity())
const legacy = () => JSON.stringify(['ledger:adjustment:v1', currentQueryIdentity(), 'cash'])
let generation = 1
let userId: number | null = 7
beforeEach(() => {
  generation = 1
  userId = 7
  mockAdjustmentDatabase()
  bindSessionPort({ get userId() { return userId }, accessToken: null, get sessionGeneration() { return generation },
    refresh: async () => false, clearSession() {}, onExpired() {} })
})
afterEach(() => {
  vi.restoreAllMocks()
  post.mockReset()
  sessionStorage.clear()
  localStorage.clear()
})

it('allows explicitly completing review after a rejected retry without posting or erasing a newer request', async () => {
  sessionStorage.setItem(legacy(), JSON.stringify(data))
  const stale = open()
  const original = await stale.pending()
  const current = open()
  const retry = await current.pending()
  post.mockRejectedValueOnce({ status: 422, code: 42200 })
  await expect(current.submit('0', '核对', retry)).rejects.toMatchObject({ code: 42200 })
  await expect(stale.finishReview(original!)).rejects.toThrow()
  expect(await open().pending()).toEqual(data)
  await current.finishReview(current.reviewedPayload()!)
  expect(await open().pending()).toBeNull()
  expect(post).toHaveBeenCalledTimes(1)
})

it('never sends if the committed claim cannot be read back', async () => {
  const intent = open()
  await intent.pending()
  vi.mocked(transactionDraftDatabase.read).mockResolvedValueOnce(undefined)
  await expect(intent.submit('0', '核对', null)).rejects.toThrow('未能核实本机记录')
  expect(post).not.toHaveBeenCalled()
  expect(await open().pending()).toMatchObject({ actual_balance: 0, reason: '核对' })
})

it('migrates only after commit, survives a new session and retries only the original payload', async () => {
  sessionStorage.setItem(legacy(), JSON.stringify(data))
  vi.mocked(transactionDraftDatabase.change).mockRejectedValueOnce(Error('quota'))
  await expect(open().pending()).rejects.toThrow()
  expect(sessionStorage.getItem(legacy())).toBe(JSON.stringify(data))
  expect(await open().pending()).toEqual(data)
  expect(sessionStorage.length).toBe(0)
  generation++
  expect(await open('bank').pending()).toBeNull()
  userId = 8
  expect(await open().pending()).toBeNull()
  userId = null
  await expect(open().pending()).rejects.toThrow()
  userId = 7
  const next = open()
  const retry = await next.pending()
  expect(retry).toEqual(data)
  expect(post).not.toHaveBeenCalled()
  post.mockResolvedValueOnce(receipt)
  await next.submit('99', '不同', retry)
  expect(post).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ data }),
    expect.objectContaining({ _sessionGeneration: 2 }))
  expect(await open().pending()).toBeNull()
})

it('blocks a restored ledger before dispatch and never imports an unstamped request into it', async () => {
  const intent = open()
  await intent.pending()
  const result = { operation_id: crypto.randomUUID(), state: 'committed_pending' }
  const key = 'personal-ledger:restoration:v1:' + encodeURIComponent('/api/v1:7')
  const save = () => localStorage.setItem(key, JSON.stringify({ owner: '/api/v1:7', result }))
  save()
  await expect(open().pending()).rejects.toThrow()
  result.state = 'completed'
  save()
  await expect(intent.submit('0', '核对', null)).rejects.toThrow()
  sessionStorage.setItem(legacy(), JSON.stringify(data))
  expect(await open().pending()).toBeNull()
  expect(post).not.toHaveBeenCalled()
})

it('rejects competing tabs even after the winning request has cleared its payload', async () => {
  const first = open(), second = open()
  await Promise.all([first.pending(), second.pending()])
  post.mockResolvedValueOnce(receipt)
  await first.submit('0', '核对', null)
  await expect(second.submit('0', '核对', null)).rejects.toThrow('已变化')
  expect(post).toHaveBeenCalledTimes(1)
})

it('never lets a late response erase another attempt or report success', async () => {
  const first = open()
  const started = deferred<void>(), response = deferred()
  post.mockImplementationOnce(() => { started.resolve(); return response.promise })
  const late = first.submit('0', '核对', null)
  await started.promise
  const second = open()
  const retry = await second.pending()
  await expect(second.submit('0', '核对', retry)).rejects.toThrow('处理中')
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31000)
  post.mockRejectedValueOnce(Error('timeout'))
  await expect(second.submit('0', '核对', retry)).rejects.toThrow('timeout')
  response.resolve(receipt)
  await expect(late).rejects.toThrow('已变化')
  expect(await open().pending()).toEqual(retry)
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1])
})

it('preserves the original request on session change during transport', async () => {
  post.mockImplementationOnce(async () => { generation++; return receipt })
  await expect(open().submit('0', '核对', null)).rejects.toThrow('会话')
  expect(await open().pending()).toEqual(post.mock.calls[0]![0].data)
})

it.each([[400, 40000], [404, 40401], [422, 42200], [409, 40903]])(
  'releases a definite rejection %i/%i', async (status, code) => {
    post.mockRejectedValueOnce({ status, code })
    await expect(open().submit('0', '核对', null)).rejects.toMatchObject({ status, code })
    expect(await open().pending()).toBeNull()
  })

it('retains an ambiguous failure through a retry rejected before receipt lookup', async () => {
  post.mockRejectedValueOnce({ status: 400 })
  await expect(open().submit('0', '核对', null)).rejects.toMatchObject({ status: 400 })
  const next = open()
  const retry = await next.pending()
  expect(retry).toEqual(post.mock.calls[0]![0].data)
  post.mockRejectedValueOnce({ status: 404, code: 40401 })
  await expect(next.submit('0', '核对', retry)).rejects.toMatchObject({ status: 404 })
  expect(await open().pending()).toEqual(retry)
})

it('waits for transaction completion and rechecks identity before sending', async () => {
  const started = deferred<void>(), commit = deferred<void>()
  const change = vi.mocked(transactionDraftDatabase.change).getMockImplementation()!
  vi.mocked(transactionDraftDatabase.change).mockImplementationOnce(async (key, update) => {
    const result = await change(key, update)
    started.resolve()
    await commit.promise
    return result
  })
  const attempt = open().submit('0', '核对', null)
  await started.promise
  expect(post).not.toHaveBeenCalled()
  generation++
  commit.resolve()
  await expect(attempt).rejects.toThrow('会话')
  expect(post).not.toHaveBeenCalled()
  expect(await open().pending()).toMatchObject({ actual_balance: 0, reason: '核对' })
})

it('preserves malformed legacy data and refuses to overwrite it', async () => {
  sessionStorage.setItem(legacy(), JSON.stringify({ ...data, actual_balance: 0.001 }))
  await expect(open().submit('0', '核对', null)).rejects.toThrow()
  expect(sessionStorage.getItem(legacy())).toContain('0.001')
  expect(transactionDraftDatabase.change).not.toHaveBeenCalled()
  expect(post).not.toHaveBeenCalled()
})
