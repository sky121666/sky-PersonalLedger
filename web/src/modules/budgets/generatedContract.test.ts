import { beforeEach, expect, it, vi } from 'vitest'
import { budgetApi } from './api'
import { familyApi } from '@/modules/family'

const { wireRequest } = vi.hoisted(() => ({ wireRequest: vi.fn() }))
vi.mock('@/platform/http/generatedRequest', () => ({ generatedRequest: wireRequest }))

beforeEach(() => vi.resetAllMocks())

it('unwraps the generated budget response without inventing metadata or a missing allowance', async () => {
  wireRequest.mockResolvedValueOnce({ code: 0, data: {
    total_budget: { id: 'total', category_id: null, amount: null, remaining: null, percentage: null, spent: 125 },
    category_budgets: [], member_budgets: [],
  } })
  const controller = new AbortController()
  const result = await budgetApi.getList('2026-10', { signal: controller.signal })
  expect(result.total_budget).toMatchObject({ amount: null, remaining: null, percentage: null, spent: 125 })
  expect(result.metadata).toBeUndefined()
  expect(wireRequest.mock.calls[0]).toEqual([
    { url: '/budgets', method: 'GET', params: { month: '2026-10' } },
    expect.objectContaining({ signal: controller.signal }),
  ])
})

it('uses the generated revision write and preserves the expected version and effective month', async () => {
  const payload = {
    amount: 250.25, alert_threshold: 80, expected_revision: 6,
    effective_month: '2026-12', is_active: true,
  }
  wireRequest.mockResolvedValueOnce({ code: 0, data: { ...payload, revision: 7 } })
  expect(await budgetApi.setRevision(payload)).toMatchObject({ revision: 7, effective_month: '2026-12' })
  expect(wireRequest.mock.calls[0]?.[0]).toMatchObject({
    url: '/budgets/revisions', method: 'POST', data: payload,
  })
})

it('keeps the generated member create contract distinct from default and enabled edits', async () => {
  wireRequest.mockResolvedValueOnce({ code: 0, data: { id: 'member', name: '家人' } })
  await familyApi.createMember({ name: '家人', is_default: true, is_enabled: false })
  expect(wireRequest.mock.calls[0]?.[0]).toMatchObject({
    url: '/family/members', method: 'POST', data: { name: '家人' },
  })
  expect(wireRequest.mock.calls[0]?.[0].data).not.toHaveProperty('is_default')
  expect(wireRequest.mock.calls[0]?.[0].data).not.toHaveProperty('is_enabled')
})

it('uses the generated member path and leaves an unchanged avatar absent from edits', async () => {
  wireRequest.mockResolvedValueOnce({ code: 0, data: { id: 'member/original', name: '改名成员' } })
  expect(await familyApi.updateMember('member/original', {
    name: '改名成员', is_default: false, is_enabled: false,
  })).toMatchObject({ name: '改名成员' })
  expect(wireRequest.mock.calls[0]?.[0]).toMatchObject({
    url: '/family/members/member%2Foriginal', method: 'PUT',
    data: { name: '改名成员', is_default: false, is_enabled: false },
  })
  expect(wireRequest.mock.calls[0]?.[0].data).not.toHaveProperty('avatar')
})
