import { existsSync } from 'node:fs'
import { beforeEach, expect, test, vi } from 'vitest'
import { requests, resetTransport } from './testing/generatedRequest'

vi.mock('@/platform/http/generatedRequest', () => import('./testing/generatedRequest'))

const generatedPath = new URL('./generated/ledger.ts', import.meta.url)

async function client() {
  expect(existsSync(generatedPath), 'P1 must generate request functions before integration').toBe(true)
  const modulePath = './generated/ledger'
  return import(modulePath) as Promise<typeof import('./generated/ledger')>
}

beforeEach(() => resetTransport())

test('transaction DELETE sends the confirmation revision as a JSON body and preserves its wire response', async () => {
  const api = await client()
  const wireBody = { code: 0, message: 'ok' }
  resetTransport(wireBody)
  const result = await api.deleteTransaction('transaction-1', { expected_revision: 'revision-1' })
  expect(requests).toHaveLength(1)
  expect(requests[0]?.method).toBe('delete')
  expect(requests[0]?.url).toBe('/transactions/transaction-1')
  expect(JSON.parse(requests[0]?.data)).toEqual({ expected_revision: 'revision-1' })
  expect(result).toEqual(wireBody)
})

test('inventory category DELETE keeps its numeric version body', async () => {
  const api = await client()
  await api.deleteInventoryCategory('category-1', { version: 7 })
  expect(requests[0]?.method).toBe('delete')
  expect(requests[0]?.url).toBe('/inventory/categories/category-1')
  expect(JSON.parse(requests[0]?.data)).toEqual({ version: 7 })
})

test('account PATCH retains explicit nulls without synthesizing absent fields', async () => {
  const api = await client()
  await api.updateAccount('account-1', { credit_limit: null, payment_day: null, remark: null })
  expect(requests[0]?.method).toBe('patch')
  expect(JSON.parse(requests[0]?.data)).toEqual({ credit_limit: null, payment_day: null, remark: null })
})

test('transaction creation retains decimal amounts, nullable references and idempotency identity', async () => {
  const api = await client()
  await api.createTransaction({
    type: 'expense', amount: 12.34, account_id: 'account-1', category_id: null,
    transaction_date: '2026-11-04', idempotency_key: 'create-1'
  })
  expect(requests[0]?.url).toBe('/transactions')
  expect(JSON.parse(requests[0]?.data)).toEqual({
    type: 'expense', amount: 12.34, account_id: 'account-1', category_id: null,
    transaction_date: '2026-11-04', idempotency_key: 'create-1'
  })
})

test('list filters keep false and decimal values and forward the caller cancellation signal', async () => {
  const api = await client()
  const controller = new AbortController()
  await api.listTransactions({ min_amount: 12.34, include_system: false, page: 2 }, { signal: controller.signal })
  expect(requests[0]?.url).toBe('/transactions')
  expect(requests[0]?.params).toEqual({ min_amount: 12.34, include_system: false, page: 2 })
  expect(requests[0]?.signal).toBe(controller.signal)
})

test('an already cancelled request reaches Axios cancellation instead of the transport adapter', async () => {
  const api = await client()
  const controller = new AbortController()
  controller.abort()
  await expect(api.listAccounts(undefined, { signal: controller.signal })).rejects.toMatchObject({ code: 'ERR_CANCELED' })
  expect(requests).toHaveLength(0)
})

test('multipart uploads carry the actual file, category and reference ID', async () => {
  const api = await client()
  const file = new File(['receipt'], 'receipt.png', { type: 'image/png' })
  const controller = new AbortController()
  await api.uploadFile({ file, category: 'transactions', ref_id: 'transaction-1' }, { signal: controller.signal })
  const body = requests[0]?.data as FormData
  expect(requests[0]?.url).toBe('/upload')
  expect(body).toBeInstanceOf(FormData)
  expect(body.get('category')).toBe('transactions')
  expect(body.get('ref_id')).toBe('transaction-1')
  expect((body.get('file') as File).name).toBe('receipt.png')
  expect(await (body.get('file') as File).text()).toBe('receipt')
  expect(requests[0]?.signal).toBe(controller.signal)
})

test('file downloads request a Blob and return the raw bytes without an envelope assumption', async () => {
  const api = await client()
  const bytes = new Blob(['receipt'], { type: 'application/octet-stream' })
  resetTransport(bytes)
  const result = await api.downloadFile({ path: 'uploads/1/transactions/id/a b.png' })
  expect(requests[0]?.responseType).toBe('blob')
  expect(requests[0]?.url).toBe('/upload/download')
  expect(requests[0]?.params).toEqual({ path: 'uploads/1/transactions/id/a b.png' })
  expect(result).toBe(bytes)
})

test('file deletion keeps its query parameter separate from revision DELETE request bodies', async () => {
  const api = await client()
  await api.deleteFile({ path: 'uploads/1/transactions/id/file.png' })
  expect(requests[0]?.url).toBe('/upload')
  expect(requests[0]?.method).toBe('delete')
  expect(requests[0]?.params).toEqual({ path: 'uploads/1/transactions/id/file.png' })
  expect(requests[0]?.data).toBeUndefined()
})

test('restore submission sends the operation header and multipart file, retaining outcome metadata', async () => {
  const api = await client()
  const operationID = '41f95d54-f6fa-4637-942c-7b9f8f5d17a4'
  const result = { code: 0, message: 'ok', data: { operation_id: operationID, state: 'completed', warnings: [] } }
  resetTransport(result)
  const file = new File(['{}'], 'backup.json', { type: 'application/json' })
  expect(await api.restoreBackup({ file }, { 'X-Restore-Operation-ID': operationID })).toEqual(result)
  expect(requests[0]?.url).toBe('/restore')
  expect(requests[0]?.headers.get('X-Restore-Operation-ID')).toBe(operationID)
  expect(await (requests[0]?.data.get('file') as File).text()).toBe('{}')
})

test('CSV downloads retain filters and a binary response type', async () => {
  const api = await client()
  const bytes = new Blob(['日期,金额\n2026-11-04,12.34\n'], { type: 'text/csv' })
  resetTransport(bytes)
  expect(await api.exportTransactionsCsv({ start_date: '2026-11-01', account_id: 'account-1' })).toBe(bytes)
  expect(requests[0]?.url).toBe('/export/transactions/csv')
  expect(requests[0]?.responseType).toBe('blob')
  expect(requests[0]?.params).toEqual({ start_date: '2026-11-01', account_id: 'account-1' })
})

test('path identifiers are encoded once without adding a second API base prefix', async () => {
  const api = await client()
  await api.getAccount('id/with ?query')
  expect(requests[0]?.url).toBe('/accounts/id%2Fwith%20%3Fquery')
})
