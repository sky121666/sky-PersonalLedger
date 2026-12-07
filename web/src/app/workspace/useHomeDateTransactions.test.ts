import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import type { InternalAxiosRequestConfig } from 'axios'
import { currentQueryIdentity, invalidateLedgerChange } from '@/platform/query'
import { deferred, flushWork } from '@/test/componentScript'
import { homeQueryHarness } from './homeQueryHarness.test-support'
import { useHomeDateTransactions } from './useHomeDateTransactions'

let host: ReturnType<typeof homeQueryHarness>
beforeEach(() => { host = homeQueryHarness() })
afterEach(() => host.dispose())
const dayA = '2025-03-01'
const dayB = '2025-03-02'
const transaction = (id: string) => ({ id, transaction_date: id })

it('appends the 101st daily transaction and refetches loaded pages after invalidation', async () => {
  let suffix = ''
  host.fixtures['/transactions'] = (config: InternalAxiosRequestConfig) => ({
    total: 101, list: Array.from({ length: config.params.page === 1 ? 100 : 1 }, (_, index) => transaction(`${config.params.page}-${index}${suffix}`)),
  })
  const date = ref(dayA)
  const model = host.run(() => useHomeDateTransactions(date, true))
  await vi.waitFor(() => expect(model.transactions.value).toHaveLength(100))
  expect(model.hasMore.value).toBe(true)
  await model.loadMore()
  expect(model.transactions.value).toHaveLength(101)
  expect(model.transactions.value[100]?.id).toBe('2-0')
  suffix = '-fresh'
  await invalidateLedgerChange(host.client, currentQueryIdentity(), { kind: 'transaction' })
  await flushWork()
  expect(model.transactions.value).toHaveLength(101)
  expect(model.transactions.value[100]?.id).toBe('2-0-fresh')
  expect(host.requests.map(request => request.params.page)).toEqual([1, 2, 1, 2])
})

it('keeps page one after a page two failure and retries only the failed next page', async () => {
  let failed = true
  host.fixtures['/transactions'] = (config: InternalAxiosRequestConfig) => {
    if (config.params.page === 2 && failed) throw Error('page two failed')
    return { total: 101, list: Array.from({ length: config.params.page === 1 ? 100 : 1 }, (_, index) => transaction(`${config.params.page}-${index}`)) }
  }
  const model = host.run(() => useHomeDateTransactions(ref(dayA), true))
  await vi.waitFor(() => expect(model.transactions.value).toHaveLength(100))
  expect(await model.loadMore()).toBe('failed')
  expect(model.transactions.value).toHaveLength(100)
  failed = false
  expect(await model.retry()).toBe('success')
  expect(model.transactions.value).toHaveLength(101)
  expect(host.requests.map(request => request.params.page)).toEqual([1, 2, 2])
})

it.each(['success', 'failure'] as const)('never overwrites the selected date with an obsolete %s response', async outcome => {
  const late = deferred()
  host.fixtures['/transactions'] = (config: InternalAxiosRequestConfig) =>
    config.params.start_date === dayA ? late.promise : { list: [transaction(dayB)], total: 1 }
  const date = ref(dayA)
  const model = host.run(() => useHomeDateTransactions(date, true))
  const loadingA = model.load()
  await vi.waitFor(() => expect(host.requests).toHaveLength(1))
  date.value = dayB
  expect(await model.load()).toBe('success')
  if (outcome === 'success') late.resolve({ list: [transaction(dayA)], total: 1 })
  else late.reject(Error('obsolete A failure'))
  expect(await loadingA).toBe('stale')
  expect(model.transactions.value.map(item => item.id)).toEqual([dayB])
  expect(model.failed.value).toBe(false)
})

it('does not show the prior date transactions after selecting a failed date', async () => {
  host.fixtures['/transactions'] = (config: InternalAxiosRequestConfig) => {
    if (config.params.start_date === dayB) throw Error('date unavailable')
    return { list: [transaction(dayA)], total: 1 }
  }
  const date = ref(dayA)
  const model = host.run(() => useHomeDateTransactions(date, true))
  expect(await model.load()).toBe('success')
  date.value = dayB
  expect(await model.load()).toBe('failed')
  expect(model.transactions.value).toEqual([])
})

it('cancels a date read after the session changes and never exposes the previous owner', async () => {
  const late = deferred()
  host.fixtures['/transactions'] = () => late.promise
  const model = host.run(() => useHomeDateTransactions(ref(dayA), true))
  const loading = model.load()
  await vi.waitFor(() => expect(host.requests).toHaveLength(1))
  host.session.userId = null
  host.session.sessionGeneration++
  await flushWork()
  expect(host.requests[0]!.signal?.aborted).toBe(true)
  expect(model.transactions.value).toEqual([])
  late.resolve({ list: [transaction(dayA)], total: 1 })
  expect(await loading).toBe('stale')
})
