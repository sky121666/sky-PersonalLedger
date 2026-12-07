import { afterEach, describe, expect, it, vi } from 'vitest'
import { componentScript, deferred, flushWork } from '@/test/componentScript'
import { isDebtAccount } from '@/utils/accountTypeRules'
import { queryHarness } from '@/modules/accounts/__tests__/queryHarness'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import { liabilityQueries } from '@/modules/liabilities'

function storage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
}

const views: ReturnType<typeof componentScript>[] = []
afterEach(() => views.splice(0).forEach(view => view.unmount()))

function setup(send: ReturnType<typeof vi.fn>, session = storage(), owner: number | (() => Promise<{ id: number }>) = 7) {
  const query = queryHarness()
  const api = { accountApi: { create: send, getList: async () => ({ list: [], total_assets: 0, total_liabilities: 0 }) }, isDebtAccount }
  const logApi = { accountLogApi: { getByAccountId: async () => ({ list: [], total: 0 }) } }
  const view = componentScript('modules/accounts/pages/AccountsPage.vue',
    ['openCreate', 'closeDialog', 'submitForm', 'form', 'showDialog', 'accountCreation', 'supportsManagedDebt'], {
      ...query.mocks,
      '@/utils/tokenRefreshPolicy': { SessionUnavailableError },
      '@/platform/session/api': { authApi: { getProfile: typeof owner === 'number' ? async () => ({ id: owner }) : owner } },
      '../api': api, './api': api, './logApi': logApi,
      '@/modules/liabilities': { liabilityQueries: { capabilities: () => ({
        ...liabilityQueries.capabilities(query.identity), queryFn: async () => null,
      }) } },
      '@/composables/useToast': { toast: { success: vi.fn(), error: vi.fn() } },
    }, {}, { sessionStorage: session })
  const result = { ...view, unmount: () => { view.unmount(); query.dispose() } }
  views.push(result)
  return result
}

describe('account creation result confirmation', () => {
  it.each([404, 409])('retains the original account intent after renewal HTTP %s', async status => {
    const send = vi.fn().mockRejectedValueOnce(new SessionUnavailableError(status)).mockResolvedValue({ id: 'saved-once' })
    const view = setup(send)
    await view.entry.openCreate(); await flushWork()
    Object.assign(view.entry.form.value, { name: '原账户', initial_balance: '125' })
    await view.entry.submitForm()
    Object.assign(view.entry.form.value, { name: '新账户', initial_balance: '999' })
    await view.entry.submitForm()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1]?.[0]).toEqual(send.mock.calls[0]?.[0])
  })
  it.each(['reopen', 'reload'] as const)('retries the original keyed request after response loss and %s', async recovery => {
    const session = storage()
    const committed = new Set<string>()
    const send = vi.fn(async (payload: Record<string, unknown>) => {
      if (!committed.has(payload.idempotency_key as string)) {
        committed.add(payload.idempotency_key as string)
        throw Error('response lost after commit')
      }
      return { id: 'saved-account' }
    })
    let view = setup(send, session)
    await view.entry.openCreate(); await flushWork()
    Object.assign(view.entry.form.value, { name: 'Original wallet', initial_balance: '125' })
    await view.entry.submitForm()
    expect(view.entry.showDialog.value).toBe(true)
    view.entry.closeDialog()
    if (recovery === 'reload') { view.unmount(); view = setup(send, session) }
    await view.entry.openCreate(); await flushWork()
    Object.assign(view.entry.form.value, { name: 'Changed wallet', type: 'credit', initial_balance: '999' })
    await view.entry.submitForm()
    expect(JSON.stringify(send.mock.calls[1])).toBe(JSON.stringify(send.mock.calls[0]))
    expect(send.mock.calls[0]![0].idempotency_key).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/i))
    expect(committed.size).toBe(1)
    expect(view.entry.showDialog.value).toBe(false)
  })

  it.each([undefined, 408, 429, 500])('retains unknown status %s even if a later retry is rejected', async status => {
    const send = vi.fn().mockRejectedValueOnce(Object.assign(Error('unknown'), { status }))
      .mockRejectedValueOnce(Object.assign(Error('later rejected'), { status: 400 }))
      .mockResolvedValue({ id: 'saved' })
    const view = setup(send)
    await view.entry.openCreate()
    Object.assign(view.entry.form.value, { name: 'Original', initial_balance: '125' })
    await view.entry.submitForm()
    view.entry.form.value.name = 'Changed'
    await view.entry.submitForm()
    view.entry.closeDialog()
    await view.entry.openCreate()
    await view.entry.submitForm()
    expect(send.mock.calls).toHaveLength(3)
    expect(JSON.stringify(send.mock.calls[1])).toBe(JSON.stringify(send.mock.calls[0]))
    expect(JSON.stringify(send.mock.calls[2])).toBe(JSON.stringify(send.mock.calls[0]))
  })

  it.each([400, 422])('permits a corrected new intent after a definitive first rejection (%s)', async status => {
    const send = vi.fn().mockRejectedValueOnce(Object.assign(Error('invalid'), { status })).mockResolvedValue({ id: 'saved' })
    const view = setup(send)
    await view.entry.openCreate()
    Object.assign(view.entry.form.value, { name: 'Original', initial_balance: '125' })
    await view.entry.submitForm()
    view.entry.form.value.name = 'Corrected'
    await view.entry.submitForm()
    expect(send.mock.calls[1]![0].name).toBe('Corrected')
    expect(send.mock.calls[1]![0].idempotency_key).not.toBe(send.mock.calls[0]![0].idempotency_key)
  })

  it('does not send or lock an unsaved intent when session storage is unavailable', async () => {
    const session = storage()
    const setItem = session.setItem
    session.setItem = () => { throw Error('quota') }
    const send = vi.fn().mockResolvedValue({ id: 'saved' })
    const view = setup(send, session)
    await view.entry.openCreate()
    view.entry.form.value.name = 'Unsent'
    await view.entry.submitForm()
    expect(send).not.toHaveBeenCalled()
    expect(view.entry.accountCreation.pending.value).toBeNull()
    session.setItem = setItem
    view.entry.form.value.name = 'Corrected after storage recovery'
    await view.entry.submitForm()
    expect(send.mock.calls[0]![0].name).toBe('Corrected after storage recovery')
  })

  it('isolates pending account requests by authenticated owner', async () => {
    const session = storage()
    const firstSend = vi.fn().mockRejectedValue(Error('unknown'))
    const first = setup(firstSend, session, 7)
    await first.entry.openCreate()
    first.entry.form.value.name = 'Owner seven'
    await first.entry.submitForm()
    const otherSend = vi.fn().mockResolvedValue({ id: 'owner-eight-account' })
    const other = setup(otherSend, session, 8)
    await other.entry.openCreate()
    other.entry.form.value.name = 'Owner eight'
    await other.entry.submitForm()
    expect(otherSend.mock.calls[0]![0].name).toBe('Owner eight')
    expect(otherSend.mock.calls[0]![0].idempotency_key).not.toBe(firstSend.mock.calls[0]![0].idempotency_key)
    expect(session.getItem('personal-ledger:account-creation-write:v1:7')).not.toBeNull()
  })

  it('blocks dispatch when the owner changes while the dialog is open', async () => {
    const profile = vi.fn().mockResolvedValueOnce({ id: 7 }).mockResolvedValue({ id: 8 })
    const send = vi.fn()
    const view = setup(send, storage(), profile)
    await view.entry.openCreate()
    view.entry.form.value.name = 'Owner seven'
    await view.entry.submitForm()
    expect(send).not.toHaveBeenCalled()
    expect(view.entry.accountCreation.ready.value).toBe(false)
  })

  it('keeps the original managed mode even when capability lookup is unavailable on retry', async () => {
    const send = vi.fn().mockRejectedValueOnce(Error('unknown')).mockResolvedValue({ id: 'managed-account' })
    const view = setup(send)
    await view.entry.openCreate()
    view.entry.supportsManagedDebt.value = true
    Object.assign(view.entry.form.value, { name: 'Managed', type: 'credit', debt_tracking_mode: 'managed', initial_balance: 1000 })
    await view.entry.submitForm()
    view.entry.closeDialog()
    view.entry.supportsManagedDebt.value = false
    await view.entry.openCreate()
    await view.entry.submitForm()
    expect(send.mock.calls).toHaveLength(2)
    expect(JSON.stringify(send.mock.calls[1])).toBe(JSON.stringify(send.mock.calls[0]))
    expect(send.mock.calls[1]![0]).toMatchObject({ debt_tracking_mode: 'managed', initial_balance: 1000 })
  })

  it('clears a definitive first rejection arriving after the dialog closes', async () => {
    const response = deferred()
    const send = vi.fn().mockImplementationOnce(() => response.promise).mockResolvedValue({ id: 'saved' })
    const session = storage()
    const view = setup(send, session)
    await view.entry.openCreate()
    view.entry.form.value.name = 'Original'
    const submitting = view.entry.submitForm()
    await flushWork()
    view.entry.closeDialog()
    response.reject(Object.assign(Error('rejected'), { status: 422 }))
    await submitting
    expect(session.getItem('personal-ledger:account-creation-write:v1:7')).toBeNull()
    await view.entry.openCreate()
    view.entry.form.value.name = 'Corrected'
    await view.entry.submitForm()
    expect(send.mock.calls[1]![0].name).toBe('Corrected')
    expect(send.mock.calls[1]![0].idempotency_key).not.toBe(send.mock.calls[0]![0].idempotency_key)
  })

  it.each([40903, 40913])('retains a terminal conflict (%s) until explicitly confirmed', async code => {
    const send = vi.fn().mockRejectedValue(Object.assign(Error('conflict'), { status: 409, code }))
    const session = storage()
    const view = setup(send, session)
    await view.entry.openCreate()
    view.entry.form.value.name = 'Original'
    await view.entry.submitForm()
    await view.entry.submitForm()
    expect(send).toHaveBeenCalledOnce()
    expect(view.entry.accountCreation.pending.value).not.toBeNull()
    expect(view.entry.accountCreation.finishConfirmation()).toBe(true)
    expect(session.getItem('personal-ledger:account-creation-write:v1:7')).toBeNull()
  })

  it('treats a successful response without an account ID as an unknown result', async () => {
    const send = vi.fn().mockResolvedValueOnce({}).mockResolvedValue({ id: 'saved-account' })
    const view = setup(send)
    await view.entry.openCreate()
    view.entry.form.value.name = 'Original'
    await view.entry.submitForm()
    expect(view.entry.showDialog.value).toBe(true)
    expect(view.entry.accountCreation.pending.value).not.toBeNull()
    view.entry.form.value.name = 'Changed'
    await view.entry.submitForm()
    expect(JSON.stringify(send.mock.calls[1])).toBe(JSON.stringify(send.mock.calls[0]))
  })

  it('does not let a late success clear a newer attempt of the same intent', async () => {
    const first = deferred()
    const session = storage()
    const send = vi.fn().mockImplementationOnce(() => first.promise)
      .mockRejectedValueOnce(Error('retry response lost')).mockResolvedValue({ id: 'saved' })
    const view = setup(send, session)
    await view.entry.openCreate()
    view.entry.form.value.name = 'Original'
    const sending = view.entry.submitForm()
    await flushWork()
    view.entry.closeDialog()
    await view.entry.openCreate()
    await view.entry.submitForm()
    first.resolve({ id: 'saved' }); await sending
    expect(view.entry.showDialog.value).toBe(true)
    expect(JSON.parse(session.getItem('personal-ledger:account-creation-write:v1:7')!).attempt).toBe(2)
    await view.entry.submitForm()
    expect(JSON.stringify(send.mock.calls[2])).toBe(JSON.stringify(send.mock.calls[0]))
    expect(view.entry.showDialog.value).toBe(false)
  })

  it('blocks a corrupted journal without silently replacing its key', async () => {
    const session = storage()
    const send = vi.fn()
    session.setItem('personal-ledger:account-creation-write:v1:7', '{corrupted')
    const view = setup(send, session)
    await view.entry.openCreate()
    view.entry.form.value.name = 'Do not send'
    await view.entry.submitForm()
    expect(send).not.toHaveBeenCalled()
    expect(session.getItem('personal-ledger:account-creation-write:v1:7')).toBe('{corrupted')
    expect(view.entry.accountCreation.ready.value).toBe(false)
  })
})
