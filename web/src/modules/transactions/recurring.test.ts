// @vitest-environment happy-dom
import { createHash } from 'node:crypto'
import { transactionDraftDatabase } from './draftDatabase'
import { recurringFingerprint } from './recurringFingerprint'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { generatedRequest } from '@/platform/http/generatedRequest'
import { currentQueryIdentity, publishLedgerChange } from '@/platform/query'
import { recurring, recurringAmount, schedule, type Rule } from './recurring'
import RecurringPanel from './RecurringPanel.vue'

vi.mock('@/platform/http/generatedRequest', () => ({ generatedRequest: vi.fn() }))
vi.mock('@/platform/query', () => ({ currentQueryIdentity: vi.fn(), publishLedgerChange: vi.fn() }))
const owner = { userId: 7, sessionGeneration: 3, origin: 'fixture', apiBase: 'fixture' }
const rule: Rule = { id: 'r1', name: '月租', remark: '', account_id: 'cash', amount: 15.01, type: 'expense', start_date: '2026-01-31',
  frequency: 'monthly', next_date: '2026-02-28', revision: 'first', is_active: true, due: true }
const data = { today: '2026-03-01', list: [rule] }
const next = { ...rule, revision: 'second', next_date: '2026-03-31', due: false }
const send = vi.mocked(generatedRequest)
const panel = () => mount(RecurringPanel, {
  props: { accounts: [{ id: 'cash', name: '现金' } as never], categories: [] },
  global: { stubs: { AppDialog: { template: '<section><slot/><slot name="footer"/></section>' }, SelectionControl: true } },
})
const disk = new Map<string, unknown>()
beforeEach(() => {
  disk.clear()
  vi.mocked(currentQueryIdentity).mockReturnValue(owner)
  vi.spyOn(transactionDraftDatabase, 'change').mockImplementation(async (key, update) => {
    const { value, result } = update(disk.get(key))
    if (value === undefined) disk.delete(key)
    else disk.set(key, value)
    return result
  })
})
afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks() })

describe('周期账单', () => {
  it('rejects malformed schedules and imprecise money', () => {
    expect(recurringAmount('000.29')).toBe(0.29)
    for (const raw of ['0', '-1', '1.009', '3e2', '90071992547409.92']) expect(recurringAmount(raw)).toBeNull()
    for (const patch of [{ type: 'transfer' }, { frequency: 'quarter' }, { due: 'yes' }, { is_active: false }, { next_date: '2026-02-30' }]) {
      expect(schedule.safeParse({ ...data, list: [{ ...rule, ...patch }] }).success).toBe(false)
    }
  })
  it('requires review, serializes repeated clicks and invalidates the original month', async () => {
    send.mockResolvedValueOnce({ data }).mockResolvedValueOnce({ data: next }).mockResolvedValueOnce({ data: { ...data, list: [next] } })
    const view = panel()
    await flushPromises()
    await view.findAll('button').find(b => b.text() === '确认入账')!.trigger('click')
    expect(send).toHaveBeenCalledTimes(1)
    expect(view.text()).toContain('现金')
    const confirm = view.findAll('button').find(b => b.text() === '确认记入账本')!
    await Promise.all([confirm.trigger('click'), confirm.trigger('click')])
    await flushPromises()
    expect(send).toHaveBeenCalledTimes(3)
    expect(send.mock.calls[1]?.[0]).toMatchObject({ url: '/recurring/r1/act', data: { action: 'confirm', expected_revision: 'first' } })
    expect(publishLedgerChange).toHaveBeenCalledWith({ kind: 'transaction', accountIds: ['cash'], months: ['2026-02'] }, owner)
    expect(view.text()).toContain('待处理 0')
    view.unmount()
  })
  it('retries the exact draft with the same UUID, then isolates a read failure', async () => {
    send.mockResolvedValueOnce({ data }).mockRejectedValueOnce(Error()).mockResolvedValueOnce({ data: { ...rule, start_date: data.today, next_date: data.today } }).mockRejectedValueOnce(Error())
    const view = panel()
    await flushPromises()
    await view.findAll('button').find(b => b.text() === '新增账单')!.trigger('click')
    const fields = view.findAll('input')
    await fields[0]!.setValue('月租')
    await fields[1]!.setValue('15.01')
    await view.get('form').trigger('submit')
    await flushPromises()
    expect(view.text()).toContain('保存结果未确认')
    await view.get('form').trigger('submit')
    await flushPromises()
    expect(send.mock.calls[1]?.[0].data.request_id).toMatch(/^[a-f0-9-]{36}$/)
    expect(send.mock.calls[2]?.[0].data).toEqual(send.mock.calls[1]?.[0].data)
    expect(view.text()).toContain('已创建周期账单')
    expect(view.text()).toContain('加载失败')
    expect(view.find('form').exists()).toBe(false)
    view.unmount()
  })
  it('reloads on conflict and keeps unsupported APIs local', async () => {
    send.mockResolvedValueOnce({ data }).mockRejectedValueOnce({ status: 409 }).mockRejectedValueOnce({ status: 404 })
    const view = panel()
    await flushPromises()
    for (const label of ['跳过本期', '确定跳过本期']) await view.findAll('button').find(b => b.text() === label)!.trigger('click')
    await flushPromises()
    expect(view.text()).toContain('账单已变化')
    expect(view.text()).toContain('暂不支持')
    expect(publishLedgerChange).not.toHaveBeenCalled()
    view.unmount()
  })
  it('uses the current revision for pause and resume and rejects unchanged success responses', async () => {
    const paused = { ...rule, is_active: false, due: false, revision: 'paused' }
    send.mockResolvedValueOnce({ data: paused }).mockResolvedValueOnce({ data: { ...rule, revision: 'active' } }).mockResolvedValueOnce({ data: rule })
    await recurring.act(owner, rule, 'pause')
    await recurring.act(owner, paused, 'resume')
    expect(send.mock.calls[1]?.[0].data).toEqual({ action: 'resume', expected_revision: 'paused' })
    await expect(recurring.act(owner, rule, 'skip')).rejects.toThrow('核对')
    expect(publishLedgerChange).not.toHaveBeenCalled()
  })
  it('blocks invalid transitions and discards late responses after session replacement', async () => {
    await expect(recurring.act(owner, next, 'confirm')).rejects.toThrow()
    expect(send).not.toHaveBeenCalled()
    send.mockResolvedValue({ data: next })
    const result = recurring.act(owner, rule, 'confirm')
    vi.mocked(currentQueryIdentity).mockReturnValue({ ...owner, sessionGeneration: 4 })
    await expect(result).rejects.toThrow('切换')
    await expect(recurring.list(owner)).rejects.toThrow('切换')
    expect(send).toHaveBeenCalledTimes(1)
    expect(publishLedgerChange).not.toHaveBeenCalled()
  })
})

describe('周期账单创建恢复', () => {
  const draft = { name: '月租', type: rule.type, amount: rule.amount, account_id: rule.account_id,
    start_date: rule.start_date, frequency: rule.frequency }
  it('matches SHA-256 for LAN deployments, Unicode and padding boundaries', () => {
    for (const text of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), '房租🧾'.repeat(128)]) {
      expect(recurringFingerprint(text)).toBe(createHash('sha256').update(text).digest('hex'))
    }
  })
  it('persists only a digest and UUID before POST, across new sessions but isolated by owner and content', async () => {
    send.mockImplementation(async config => {
      expect([...disk.values()]).toContain(config.data.request_id)
      throw Error('offline')
    })
    for (const identity of [owner, { ...owner, userId: 9 }, { ...owner, apiBase: 'another' }, { ...owner, origin: 'another' }]) {
      vi.mocked(currentQueryIdentity).mockReturnValue(identity)
      await expect(recurring.create(identity, draft)).rejects.toThrow('offline')
    }
    const restarted = { ...owner, sessionGeneration: 5 }
    vi.mocked(currentQueryIdentity).mockReturnValue(restarted)
    await expect(recurring.create(restarted, { ...draft, amount: 11 })).rejects.toThrow('offline')
    expect(new Set(disk.values()).size).toBe(5)
    for (const key of disk.keys()) expect(key).toMatch(/^recurring:v1:[a-f0-9]{64}$/)
    send.mockResolvedValueOnce({ data: rule })
    await recurring.create(restarted, { remark: '', ...draft, name: ' 月租 ' })
    expect(send.mock.calls[5]![0].data).toEqual(send.mock.calls[0]![0].data)
    expect(disk.size).toBe(4)
  })
  it('reopening the panel only reads until the user resubmits the same bill', async () => {
    send.mockResolvedValueOnce({ data }).mockRejectedValueOnce(Error('offline'))
      .mockResolvedValueOnce({ data }).mockRejectedValueOnce(Error('offline'))
    for (const generation of [3, 4]) {
      vi.mocked(currentQueryIdentity).mockReturnValue({ ...owner, sessionGeneration: generation })
      const view = panel()
      await flushPromises()
      expect(send.mock.calls[send.mock.calls.length - 1]?.[0].method).toBe('GET')
      await view.findAll('button').find(b => b.text() === '新增账单')!.trigger('click')
      await view.findAll('input')[0]!.setValue('月租')
      await view.findAll('input')[1]!.setValue('15.01')
      await view.get('form').trigger('submit')
      await flushPromises()
      expect(view.text()).toContain('保存结果未确认')
      view.unmount()
    }
    expect(send).toHaveBeenCalledTimes(4)
    expect(send.mock.calls[1]![0].data).toEqual(send.mock.calls[3]![0].data)
  })
  it('rechecks the owner after storage commits and before sending', async () => {
    const pending = recurring.create(owner, draft)
    vi.mocked(currentQueryIdentity).mockReturnValue({ ...owner, sessionGeneration: 4 })
    await expect(pending).rejects.toThrow('切换')
    expect(send).not.toHaveBeenCalled()
  })
  it('blocks storage failure, corrupt records and unverified owners', async () => {
    vi.mocked(transactionDraftDatabase.change).mockRejectedValueOnce(Error('full'))
    await expect(recurring.create(owner, draft)).rejects.toThrow('尚未发送')
    vi.mocked(transactionDraftDatabase.change).mockImplementationOnce(async (_, update) => update('bad').result)
    await expect(recurring.create(owner, draft)).rejects.toThrow('尚未发送')
    await expect(recurring.create({ ...owner, userId: null }, draft)).rejects.toThrow()
    expect(send).not.toHaveBeenCalled()
  })
  it('keeps uncertain errors and late replies, releases business rejection', async () => {
    for (const status of [429, 500, 422]) {
      send.mockRejectedValueOnce({ status })
      await expect(recurring.create(owner, draft)).rejects.toMatchObject({ status })
      expect(disk.size).toBe(status === 422 ? 0 : 1)
    }
    expect(send.mock.calls[0]![0].data).toEqual(send.mock.calls[2]![0].data)
    send.mockImplementationOnce(async () => {
      vi.mocked(currentQueryIdentity).mockReturnValue({ ...owner, sessionGeneration: 10 })
      return { data: rule }
    })
    await expect(recurring.create(owner, draft)).rejects.toThrow('切换')
    expect(disk.size).toBe(1)
  })
  it('shares UUID across overlapping tabs and ignores stale cleanup', async () => {
    let finish!: () => void
    const gate = new Promise<void>(resolve => { finish = resolve })
    send.mockImplementationOnce(async () => { await gate; return { data: rule } })
      .mockResolvedValueOnce({ data: rule }).mockRejectedValueOnce(Error('offline'))
    const first = recurring.create(owner, draft)
    await recurring.create(owner, draft)
    expect(send.mock.calls[0]![0].data).toEqual(send.mock.calls[1]![0].data)
    await expect(recurring.create(owner, draft)).rejects.toThrow('offline')
    finish()
    await first
    expect([...disk.values()]).toEqual([send.mock.calls[2]![0].data.request_id])
  })
})
