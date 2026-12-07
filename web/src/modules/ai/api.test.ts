import { beforeEach, expect, it, vi } from 'vitest'
const request = vi.hoisted(() => vi.fn().mockResolvedValue({ code: 0, data: { ok: true } }))
vi.mock('@/platform/http/generatedRequest', () => ({ generatedRequest: request }))
import { aiApi } from './api'
beforeEach(() => request.mockClear())

it('allows the server connection-test deadline plus response overhead', async () => {
  await aiApi.testProvider('fixture')
  expect(request).toHaveBeenCalledWith({ url: '/ai/providers/fixture/test', method: 'POST' }, { timeout: 15_000 })
})

it('allows the AI generation deadline plus response overhead', async () => {
  const params = { report_type: 'weekly', period_start: '2026-10-19', period_end: '2026-10-23', mask_names: true }
  await aiApi.generateReport(params)
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: '/ai/reports/generate', method: 'POST', data: params }), { timeout: 60_000 })
})

it('keeps an explicit unmasked request and rejects an unsupported report type before dispatch', async () => {
  const params = { report_type: 'monthly', period_start: '2026-10-01', period_end: '2026-10-31', mask_names: false }
  await aiApi.generateReport(params)
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ data: params }), { timeout: 60_000 })
  await expect(aiApi.generateReport({ ...params, report_type: 'unsupported' })).rejects.toThrow()
  expect(request).toHaveBeenCalledTimes(1)
})
