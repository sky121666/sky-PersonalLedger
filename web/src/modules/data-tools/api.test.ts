import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'
import { afterEach, beforeEach, expect, it } from 'vitest'
import client from '@/platform/http/client'
import { bindSessionPort } from '@/platform/session/port'
import { transactionImportApi } from './importApi'
import { backupApi } from './backupApi'
import { reconciliationApi, pageSize } from './reconciliationApi'
import { dataExportApi } from './exportApi'

const originalAdapter = client.defaults.adapter
const requests: InternalAxiosRequestConfig[] = []
let payload: unknown
beforeEach(() => {
  requests.length = 0
  bindSessionPort({ accessToken: null, userId: 1, sessionGeneration: 0, refresh: async () => false, clearSession() {}, onExpired() {} })
  client.defaults.adapter = (async config => {
    requests.push(config)
    return { data: config.responseType === 'blob' ? payload : { code: 0, message: 'ok', data: payload }, status: 200, statusText: 'OK', headers: { 'content-disposition': 'attachment; filename="fixture.json"' }, config }
  }) satisfies AxiosAdapter
})
afterEach(() => { client.defaults.adapter = originalAdapter })

it('uploads the original file and unpacks import status without losing null or encoded batch IDs', async () => {
  payload = { id: 'import/fixture', format: 'json', status: 'previewed', rows: [] }
  const file = new File(['[]'], 'fixture.json', { type: 'application/json' })
  expect(await transactionImportApi.preview(file)).toEqual(payload)
  expect((requests[0]?.data as FormData).get('file')).toBe(file)
  await transactionImportApi.get('import/fixture')
  expect(requests[1]?.url).toBe('/imports/transactions/import%2Ffixture')
  payload = null
  expect(await transactionImportApi.recent()).toBeNull()
  payload = { list: [] }
  expect(await transactionImportApi.list()).toEqual({ list: [] })
  expect(requests[3]?.params).toEqual({ limit: 64 })
})

it('keeps backup bytes, response headers and filename available as an Axios response', async () => {
  payload = new Blob(['fixture'], { type: 'application/json' })
  const response = await backupApi.download()
  expect(response.data).toBe(payload)
  expect(response.headers['content-disposition']).toBe('attachment; filename="fixture.json"')
  expect(requests[0]?.responseType).toBe('blob')
  payload = { enabled: true, frequency: 'weekly', hour: 5, max_backups: 20 }
  expect(await backupApi.settings()).toEqual(payload)
})

it('keeps CSV bytes and headers with the complete export filter', async () => {
  payload = new Blob(['date,amount\\n2026-11-01,50.00'], { type: 'text/csv' })
  const filter = { start_date: '2026-11-01', end_date: '2026-11-04', type: 'expense', account_id: 'fixture-account' }
  const response = await dataExportApi.csv(filter)
  expect(response.data).toBe(payload)
  expect(response.headers['content-disposition']).toContain('fixture.json')
  expect(requests[0]?.params).toEqual(filter)
  expect(requests[0]?.url).toBe('/export/transactions/csv')
  expect(requests[0]?.responseType).toBe('blob')
})

it('uses the batch reconciliation route with paging and the revision in the final body', async () => {
  payload = { revision: 'r' }
  const id = 'batch/x'
  const url = '/imports/transactions/batch%2Fx/reconciliation'
  expect(await reconciliationApi.page(id, pageSize, {})).toEqual(payload)
  expect(requests[0]).toMatchObject({ url, method: 'get', params: { offset: pageSize, limit: pageSize } })
  const data = { revision: 'r', decisions: [{ row: 1, action: 'skip' as const }] }
  await reconciliationApi.commit(id, data, {})
  expect(requests[1]).toMatchObject({ url, method: 'post', data: JSON.stringify(data) })
})
