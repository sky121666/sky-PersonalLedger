import { beforeEach, describe, expect, it, vi } from 'vitest'

import { generatedRequest } from '@/platform/http/generatedRequest'
import { transactionImportApi } from './importApi'

vi.mock('@/platform/http/generatedRequest', () => ({
  generatedRequest: vi.fn(),
}))

describe('transaction import API contract', () => {
  beforeEach(() => vi.clearAllMocks())

  it('uses preview, validate, commit, rollback and status routes', async () => {
    vi.mocked(generatedRequest).mockResolvedValue({ code: 0, data: { id: 'import-1' } })
    const file = new File(['a,b'], 'transactions.csv', { type: 'text/csv' })

    await transactionImportApi.preview(file)
    await transactionImportApi.get('import-1')
    await transactionImportApi.recent()
    await transactionImportApi.list()
    await transactionImportApi.validate('import-1')
    await transactionImportApi.commit('import-1')
    await transactionImportApi.rollback('import-1')

    const calls = vi.mocked(generatedRequest).mock.calls.map(([config]) => config)
    expect(calls[0]).toMatchObject({ url: '/imports/transactions/preview', method: 'POST' })
    expect((calls[0]?.data as FormData).get('file')).toBe(file)
    expect(calls.slice(1).map(config => [config.method, config.url])).toEqual([
      ['GET', '/imports/transactions/import-1'],
      ['GET', '/imports/transactions/recent'],
      ['GET', '/imports/transactions'],
      ['POST', '/imports/transactions/import-1/validate'],
      ['POST', '/imports/transactions/import-1/commit'],
      ['POST', '/imports/transactions/import-1/rollback'],
    ])
    expect(calls[3]?.params).toEqual({ limit: 64 })
  })
})
