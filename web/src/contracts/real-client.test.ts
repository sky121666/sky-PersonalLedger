import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { beforeEach, expect, test, vi } from 'vitest'
import { bindSessionPort } from '@/platform/session/port'
import { deleteInventoryCategory, deleteTransaction, downloadFile, listAccounts, restoreBackup, uploadFile } from './generated/ledger'

const refresh = vi.fn(async () => false)
const clearSession = vi.fn()
const onExpired = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  bindSessionPort({ accessToken: null, sessionGeneration: 0, refresh, clearSession, onExpired })
})

test('generated DELETE traverses the real generatedRequest and client while preserving its body and raw envelope', async () => {
  const requests: InternalAxiosRequestConfig[] = []
  const wire = { code: 0, message: 'ok' }
  const controller = new AbortController()
  const result = await deleteTransaction('transaction-1', { expected_revision: 'revision-1' }, {
    signal: controller.signal,
    adapter: async config => {
      requests.push(config)
      return { data: wire, status: 200, statusText: 'OK', headers: {}, config }
    }
  })
  expect(result).toEqual(wire)
  expect(requests).toHaveLength(1)
  expect(requests[0]?.baseURL).toBe('/api/v1')
  expect(requests[0]?.url).toBe('/transactions/transaction-1')
  expect(requests[0]?.method).toBe('delete')
  expect(requests[0]?.signal).toBe(controller.signal)
  expect(JSON.parse(requests[0]?.data)).toEqual({ expected_revision: 'revision-1' })
})

test('the real generatedRequest preserves the safe Axios cancellation marker without clearing the session', async () => {
  const controller = new AbortController()
  controller.abort()
  const adapter = vi.fn()
  const error = await listAccounts(undefined, { signal: controller.signal, adapter }).catch(failure => failure)
  expect(error).toMatchObject({ name: 'CanceledError', code: 'ERR_CANCELED', __CANCEL__: true })
  expect(axios.isCancel(error)).toBe(true)
  expect(error).not.toHaveProperty('config')
  expect(error).not.toHaveProperty('request')
  expect(error).not.toHaveProperty('response')
  expect(adapter).not.toHaveBeenCalled()
  expect(refresh).not.toHaveBeenCalled()
  expect(clearSession).not.toHaveBeenCalled()
  expect(onExpired).not.toHaveBeenCalled()
})

test('the real generatedRequest returns download bytes through the Blob branch without JSON-envelope decoding', async () => {
  const wire = new Blob(['receipt'], { type: 'application/octet-stream' })
  const requests: InternalAxiosRequestConfig[] = []
  const result = await downloadFile({ path: '1/transactions/id/receipt.png' }, {
    adapter: async config => {
      requests.push(config)
      return { data: wire, status: 200, statusText: 'OK', headers: {}, config }
    }
  })
  expect(result).toBe(wire)
  expect(requests[0]?.baseURL).toBe('/api/v1')
  expect(requests[0]?.responseType).toBe('blob')
  expect(requests[0]?.params).toEqual({ path: '1/transactions/id/receipt.png' })
})

test('the real generatedRequest keeps the inventory DELETE version as a JSON body', async () => {
  const requests: InternalAxiosRequestConfig[] = []
  await deleteInventoryCategory('category-1', { version: 7 }, {
    adapter: async config => {
      requests.push(config)
      return { data: { code: 0, message: 'ok' }, status: 200, statusText: 'OK', headers: {}, config }
    }
  })
  expect(requests[0]?.url).toBe('/inventory/categories/category-1')
  expect(requests[0]?.method).toBe('delete')
  expect(JSON.parse(requests[0]?.data)).toEqual({ version: 7 })
})

test('the real upload retains multipart contents, cancellation signal and progress options', async () => {
  const requests: InternalAxiosRequestConfig[] = []
  const controller = new AbortController()
  const onUploadProgress = vi.fn()
  const wire = {
    code: 0, message: 'ok', data: {
      id: 'attachment-1', filename: 'receipt.txt', path: '1/transactions/id/receipt.txt',
      url: '/uploads/1/transactions/id/receipt.txt', size: 7, mime_type: 'text/plain'
    }
  }
  const result = await uploadFile({
    file: new File(['receipt'], 'receipt.txt', { type: 'text/plain' }),
    category: 'transactions', ref_id: 'transaction-1'
  }, {
    signal: controller.signal, onUploadProgress,
    adapter: async config => {
      requests.push(config)
      return { data: wire, status: 200, statusText: 'OK', headers: {}, config }
    }
  })
  expect(result).toEqual(wire)
  expect(requests[0]?.url).toBe('/upload')
  expect(requests[0]?.data).toBeInstanceOf(FormData)
  expect(requests[0]?.data.get('category')).toBe('transactions')
  expect(requests[0]?.data.get('ref_id')).toBe('transaction-1')
  expect(await requests[0]?.data.get('file').text()).toBe('receipt')
  expect(requests[0]?.signal).toBe(controller.signal)
  expect(requests[0]?.onUploadProgress).toBe(onUploadProgress)
})

test.each(['unknown', 'not_committed', 'committed_pending', 'completed'])('the real transport retains restore outcome %s on an HTTP error without exposing Axios internals', async state => {
  const operationID = '41f95d54-f6fa-4637-942c-7b9f8f5d17a4'
  const outcome = { operation_id: operationID, state, warnings: ['inspect the operation before retrying'] }
  const file = new File(['{}'], 'backup.json', { type: 'application/json' })
  const error = await restoreBackup({ file }, { 'X-Restore-Operation-ID': operationID }, {
    adapter: async config => {
      throw new AxiosError('unavailable', 'ERR_BAD_RESPONSE', config, undefined, {
        data: { code: 50302, message: 'pending', data: outcome },
        status: 503, statusText: 'Service Unavailable', headers: {}, config
      })
    }
  }).catch(failure => failure)
  expect(error).toMatchObject({ status: 503, code: 50302, restoreResult: outcome })
  expect(error).not.toHaveProperty('config')
  expect(error).not.toHaveProperty('response')
})
