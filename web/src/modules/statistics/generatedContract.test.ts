import { beforeEach, expect, it, vi } from 'vitest'
import { reportApi, statisticsApi } from './api'

const { wireRequest } = vi.hoisted(() => ({ wireRequest: vi.fn() }))
vi.mock('@/platform/http/generatedRequest', () => ({ generatedRequest: wireRequest }))
beforeEach(() => vi.resetAllMocks())

it('unwraps generated monthly statistics and keeps the explicit month over compatibility params', async () => {
  wireRequest.mockResolvedValueOnce({ code: 0, data: {
    income: 100, expense: 25, balance: 75, income_change: 0, expense_change: 0, daily_average: 1, transaction_count: 2,
  } })
  const result = await statisticsApi.getOverview('2026-10', { params: { month: '2026-09', period: 'year' } })
  expect(result).toMatchObject({ income: 100, expense: 25, balance: 75 })
  expect(wireRequest.mock.calls[0]?.[0]).toMatchObject({
    url: '/statistics/overview', method: 'GET', params: { month: '2026-10', period: 'year' },
  })
  expect(wireRequest.mock.calls[0]?.[1]?.params).toEqual({ month: '2026-10', period: 'year' })
})

it('preserves the generated category type and cancellation option', async () => {
  const controller = new AbortController()
  wireRequest.mockResolvedValueOnce({ code: 0, data: { total: 15, items: [] } })
  expect(await statisticsApi.getCategoryStats('2026-10', 'income', { signal: controller.signal })).toEqual({ total: 15, items: [] })
  expect(wireRequest.mock.calls[0]).toEqual([
    { url: '/statistics/categories', method: 'GET', params: { month: '2026-10', type: 'income' } },
    { signal: controller.signal },
  ])
})

it('unwraps generated report years and an explicitly requested year', async () => {
  wireRequest.mockResolvedValueOnce({ code: 0, data: { years: [2026, 2020] } })
  expect(await reportApi.years()).toEqual([2026, 2020])
  wireRequest.mockResolvedValueOnce({ code: 0, data: { year: 2020, net_savings: -25 } })
  expect(await reportApi.year(2020)).toMatchObject({ year: 2020, net_savings: -25 })
  expect(wireRequest.mock.calls[1]?.[0]).toMatchObject({
    url: '/export/report/yearly', method: 'GET', params: { year: 2020 },
  })
})
