import { beforeEach, afterEach, describe, expect, it } from 'vitest'
import type { InternalAxiosRequestConfig } from 'axios'
import client from '@/platform/http/client'
import { bindSessionPort } from '@/platform/session/port'
import { transactionApi } from './api'
import { templateApi } from './templateApi'
import { fileApi } from './fileApi'

const originalAdapter = client.defaults.adapter
let requests: InternalAxiosRequestConfig[]
let result: unknown
beforeEach(() => {
  requests = []
  result = null
  bindSessionPort({ userId: 7, sessionGeneration: 2, accessToken: null, refresh: async () => false, clearSession() {}, onExpired() {} })
  client.defaults.adapter = async config => {
    requests.push(config)
    return {
      data: config.responseType === 'blob' ? result : { code: 0, message: 'ok', data: result },
      status: 200, statusText: 'OK', headers: {}, config,
    }
  }
})
afterEach(() => { client.defaults.adapter = originalAdapter })

describe('transaction module consumes the generated wire contract', () => {
  it('unwraps transaction pages without replacing null or encoded fields', async () => {
    result = { list: [{ id: 'history', spending_amount: null, member_id: null, category_id: null, images: '["a.pdf"]', tags: '["周末 & 聚餐"]' }],
      total: 1, page: 1, page_size: 20, summary: { income: 0, expense: 5, net: -5 } }
    const page = await transactionApi.getList({ tag_name: '周末 & 聚餐', uncategorized: true, scope: 'statistics', type: 'expense', with_summary: true })
    expect(page).toEqual(result)
    expect(requests[0]!.params).toEqual({ tag_name: '周末 & 聚餐', uncategorized: true, scope: 'statistics', type: 'expense', with_summary: true })
  })

  it('keeps the original create key, payload and edit revision on the generated routes', async () => {
    result = { id: 'saved', edit_version: 'new' }
    const payload = {
      type: 'expense' as const, amount: 12.34, account_id: 'cash', category_id: 'food',
      transaction_date: '2026-11-04T02:00:00Z', tags: '["周末 & 聚餐"]', images: '',
      idempotency_key: '11111111-1111-4111-8111-111111111111',
    }
    await transactionApi.create(payload, { _sessionGeneration: 2 } as any)
    await transactionApi.update('id/with spaces', { ...payload, expected_revision: 'confirmed-version' })
    expect(JSON.parse(requests[0]!.data)).toEqual(payload)
    expect(JSON.parse(requests[1]!.data)).toEqual({ ...payload, expected_revision: 'confirmed-version' })
    expect(requests[1]!.url).toBe('/transactions/id%2Fwith%20spaces')
    expect((requests[0] as any)._sessionGeneration).toBe(2)
  })

  it('unwraps templates and preserves the pending application payload including null amount', async () => {
    result = { list: [] }
    expect(await templateApi.list()).toEqual([])
    const payload = { idempotency_key: 'original-key', amount: null, transaction_date: '2026-11-04T02:00:00Z' }
    result = { id: 'applied' }
    await templateApi.apply('template/1', payload)
    expect(requests[1]!.url).toBe('/templates/template%2F1/apply')
    expect(JSON.parse(requests[1]!.data)).toEqual(payload)
  })

  it('retains confirmed revisions in generated DELETE bodies and encodes the transaction path', async () => {
    result = null
    await transactionApi.delete('transaction/a & b', 'reviewed-version')
    await transactionApi.batchDelete(['first', 'second'], { first: 'version-1', second: 'version-2' })
    expect(requests[0]!.method).toBe('delete')
    expect(requests[0]!.url).toBe('/transactions/transaction%2Fa%20%26%20b')
    expect(JSON.parse(requests[0]!.data)).toEqual({ expected_revision: 'reviewed-version' })
    expect(requests[1]!.method).toBe('post')
    expect(requests[1]!.url).toBe('/transactions/batch-delete')
    expect(JSON.parse(requests[1]!.data)).toEqual({
      ids: ['first', 'second'], expected_revisions: { first: 'version-1', second: 'version-2' },
    })
  })

  it('keeps multipart bytes and sends file removal/download paths in URL parameters', async () => {
    const data = new FormData()
    data.append('file', new File(['original receipt'], 'receipt.pdf', { type: 'application/pdf' }))
    data.append('category', 'transactions')
    data.append('ref_id', 'transaction-1')
    result = { filename: 'receipt.pdf', path: 'transactions/a & b.pdf', size: 16, url: '' }
    await fileApi.upload(data)
    const sent = requests[0]!.data as FormData
    expect(await (sent.get('file') as File).text()).toBe('original receipt')
    expect((sent.get('file') as File).name).toBe('receipt.pdf')
    expect(sent.get('category')).toBe('transactions')
    expect(sent.get('ref_id')).toBe('transaction-1')
    result = { message: 'deleted' }
    await fileApi.delete('transactions/a & b.pdf')
    expect(requests[1]!.method).toBe('delete')
    expect(requests[1]!.params).toEqual({ path: 'transactions/a & b.pdf' })
    expect(requests[1]!.data).toBeUndefined()
    result = new Blob(['original receipt'], { type: 'application/pdf' })
    const objectUrl = await fileApi.previewObjectUrl('transactions/a & b.pdf')
    expect(requests[2]!.params).toEqual({ path: 'transactions/a & b.pdf' })
    expect(requests[2]!.responseType).toBe('blob')
    expect(await (await fetch(objectUrl)).text()).toBe('original receipt')
    URL.revokeObjectURL(objectUrl)
  })
})
