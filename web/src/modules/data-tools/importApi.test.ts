import { beforeEach, describe, expect, it, vi } from 'vitest'

import { generatedRequest } from '@/platform/http/generatedRequest'
import { transactionImportApi } from './importApi'

vi.mock('@/platform/http/generatedRequest', () => ({
  generatedRequest: vi.fn(),
}))

describe('transaction import API contract', () => {
  beforeEach(() => vi.clearAllMocks())

  it('sends only the target account and untouched channel file for automatic detection', async () => {
    vi.mocked(generatedRequest).mockResolvedValue({ code: 0, data: { format: 'wechat' } })
    const file = new File(['synthetic'], 'bill.xlsx')
    await expect(transactionImportApi.preview(file, undefined, ' ')).rejects.toThrow('请选择目标账户')
    expect(generatedRequest).not.toHaveBeenCalled()
    await transactionImportApi.preview(file, undefined, 'active-1')
    const body = vi.mocked(generatedRequest).mock.calls[0]![0].data as FormData
    expect(body.get('account_id')).toBe('active-1')
    expect(body.get('file')).toBe(file)
    expect(body.has('format')).toBe(false)
  })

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
    expect((calls[0]?.data as FormData).has('account_id')).toBe(false)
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
