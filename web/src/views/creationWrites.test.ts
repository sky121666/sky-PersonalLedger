import { afterEach, describe, expect, it, vi } from 'vitest'
import { componentScript, deferred, flushWork } from '@/modules/liabilities/componentScript.test-utils'
import * as creationJournal from '@/utils/creationWriteJournal'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'

function storage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  }
}
const template = { id: 'original-template', name: '午餐', amount: 25, type: 'expense', account_id: 'cash', category_id: 'food' }
const views: ReturnType<typeof componentScript>[] = []
afterEach(() => views.splice(0).forEach(view => view.unmount()))

for (const kind of ['Template', 'Lending'] as const) {
  function setup(send: ReturnType<typeof vi.fn>, session = storage(), profile = vi.fn().mockResolvedValue({ id: 7 }), viewKind = kind) {
    const kind = viewKind
    const toast = { error: vi.fn(), warning: vi.fn(), success: vi.fn() }
    const notify = vi.fn()
    const view = componentScript(kind === 'Template' ? 'modules/transactions/TemplatesPage.vue' : 'modules/liabilities/pages/LendingPage.vue', kind === 'Template'
      ? ['openApply', 'applyTemplate', 'applyingTemplate', 'applyForm', 'finishApplyConfirmation', 'writeState: applyWrite']
      : ['openCreate', 'submitForm', 'closeDialog', 'form', 'showDialog', 'finishCreationConfirmation', 'writeState: creationWrite'], {
      '@/modules/identity': { authApi: { getProfile: profile } },
      '@/modules/transactions': {
        templateApi: { apply: send, list: async () => [] },
        deleteRemovedAttachments: async () => [],
      },
      '@/modules/liabilities': { lendingApi: { create: send, list: async () => [], getSummary: async () => ({}) } },
      '@/modules/accounts': { accountApi: { getList: async () => ({ list: [] }) } },
      '@/modules/classification': { categoryApi: { getList: async () => [] } },
      '@/composables/useToast': { toast },
      './publish': { publishLedgerChange: notify },
      // The app shares one journal module between component instances. Share the
      // real module here too; componentScript otherwise isolates its module cache.
      '@/utils/creationWriteJournal': { ...creationJournal,
        createCreationJournal: (owner: number, operation: creationJournal.CreationCommand['kind']) => creationJournal.createCreationJournal(owner, operation, session),
      },
    }, {}, { sessionStorage: session })
    views.push(view)
    return {
      ...view, toast, notify,
      async open(other = false) {
        if (kind === 'Template') await view.entry.openApply(other ? { ...template, id: 'other-template', name: '晚餐' } : template)
        else await view.entry.openCreate(other ? 'borrow_in' : 'lend_out')
        await flushWork()
      },
      edit() {
        if (kind === 'Template') Object.assign(view.entry.applyForm.value, { amount: '95', transaction_date: '2026-10-31T08:30' })
        else Object.assign(view.entry.form.value, { contact_name: '测试借款人', principal: 100, lend_date: '2026-10-31T08:30', due_date: '2026-11-30T09:00', account_id: 'cash', create_transaction: false })
      },
      submit: () => kind === 'Template' ? view.entry.applyTemplate() : view.entry.submitForm(),
      finishConfirmation: () => kind === 'Template' ? view.entry.finishApplyConfirmation() : view.entry.finishCreationConfirmation(),
      async close() {
        if (kind === 'Template') view.entry.applyingTemplate.value = null
        else view.entry.closeDialog()
        await flushWork()
      },
      isOpen: () => kind === 'Template' ? !!view.entry.applyingTemplate.value : view.entry.showDialog.value,
      payload: (call: any[]) => call[kind === 'Template' ? 1 : 0],
    }
  }

  describe(`${kind} creation confirmation`, () => {
    it.each([404, 409])('retains the original intent after session renewal HTTP %s', async status => {
      const send = vi.fn().mockRejectedValueOnce(new SessionUnavailableError(status)).mockResolvedValue({ id: 'saved-once' })
      const view = setup(send)
      await view.open(); view.edit(); await view.submit()
      if (kind === 'Template') view.entry.applyForm.value.amount = '999'
      else view.entry.form.value.principal = 999
      await view.submit()
      expect(send).toHaveBeenCalledTimes(2)
      expect(view.payload(send.mock.calls[1]!)).toEqual(view.payload(send.mock.calls[0]!))
    })
    it.each(['reopen', 'reload'] as const)('reuses byte-identical request and original target/type after %s', async recovery => {
      const session = storage()
      const committed = new Set<string>()
      const send = vi.fn(async (...args: any[]) => {
        const payload = args[kind === 'Template' ? 1 : 0]
        if (!committed.has(payload.idempotency_key)) {
          committed.add(payload.idempotency_key)
          throw Error('response lost after commit')
        }
        return { id: 'saved-once' }
      })
      let view = setup(send, session)
      await view.open()
      view.edit()
      await view.submit()
      expect(view.isOpen()).toBe(true)
      await view.close()
      if (recovery === 'reload') { view.unmount(); view = setup(send, session) }
      await view.open(true)
      // A changed template/type and even programmatic edits cannot replace an unknown request.
      view.edit()
      if (kind === 'Template') view.entry.applyForm.value.amount = '999'
      else Object.assign(view.entry.form.value, { principal: 999, type: 'borrow_in' })
      await view.submit()
      expect(send).toHaveBeenCalledTimes(2)
      expect(JSON.stringify(send.mock.calls[1])).toBe(JSON.stringify(send.mock.calls[0]))
      expect(view.payload(send.mock.calls[0]!).idempotency_key).toMatch(/^[0-9a-f-]{36}$/i)
      expect(committed.size).toBe(1)
      expect(view.isOpen()).toBe(false)
      expect(view.notify).toHaveBeenCalledOnce()
    })

    it.each([undefined, 500, 408, 429])('never unlocks a request with uncertain status %s when its retry returns 400', async status => {
      const send = vi.fn().mockRejectedValueOnce(Object.assign(Error('unknown'), { status }))
        .mockRejectedValueOnce(Object.assign(Error('later invalid'), { status: 400 })).mockResolvedValue({ id: 'saved' })
      const view = setup(send)
      await view.open(); view.edit()
      await view.submit(); await view.submit()
      await view.close(); await view.open(true); view.edit()
      await view.submit()
      expect(send.mock.calls).toHaveLength(3)
      expect(JSON.stringify(send.mock.calls[2])).toBe(JSON.stringify(send.mock.calls[0]))
    })

    it.each([400, 422, 404])('unlocks a definitively rejected first attempt (%s)', async status => {
      const send = vi.fn().mockRejectedValueOnce(Object.assign(Error('invalid'), { status })).mockResolvedValue({})
      const view = setup(send)
      await view.open(); view.edit(); await view.submit()
      if (kind === 'Template') view.entry.applyForm.value.amount = '200'
      else view.entry.form.value.principal = 200
      await view.submit()
      expect(view.payload(send.mock.calls[1]!)[kind === 'Template' ? 'amount' : 'principal']).toBe(200)
      expect(view.payload(send.mock.calls[1]!).idempotency_key).not.toBe(view.payload(send.mock.calls[0]!).idempotency_key)
    })

    for (const exit of ['close', 'unmount'] as const) {
      it.each([400, 422, 404])(`unlocks an already restored intent after ${exit} when its first rejection (%s) arrives`, async status => {
        const session = storage(), response = deferred()
        const storageKey = `personal-ledger:${kind.toLowerCase()}-creation-write:v1:7`
        const send = vi.fn().mockImplementationOnce(() => response.promise).mockResolvedValue({})
        let view = setup(send, session)
        await view.open(); view.edit()
        const first = view.submit(); await flushWork()
        const original = JSON.parse(session.getItem(storageKey)!)
        expect(original.attempt).toBe(1)
        const oldView = view
        if (exit === 'close') await view.close()
        else { view.unmount(); view = setup(send, session) }
        await view.open(true)
        expect(view.entry.writeState.pending.value.key).toBe(original.key)
        expect(view.entry.writeState.locked.value).toBe(true)
        expect(send).toHaveBeenCalledOnce()
        const draft = JSON.stringify(kind === 'Template' ? view.entry.applyForm.value : view.entry.form.value)

        response.reject(Object.assign(Error('definitively rejected'), { status })); await first
        expect(session.getItem(storageKey)).toBeNull()
        expect(view.entry.writeState.pending.value).toBeNull()
        expect(view.entry.writeState.locked.value).toBe(false)
        expect(view.entry.writeState.terminal.value).toBeNull()
        expect(view.isOpen()).toBe(true)
        expect(JSON.stringify(kind === 'Template' ? view.entry.applyForm.value : view.entry.form.value)).toBe(draft)
        expect(oldView.toast.error).not.toHaveBeenCalled()
        expect(view.notify).not.toHaveBeenCalled()
        if (kind === 'Template') view.entry.applyForm.value.amount = '200'
        else view.entry.form.value.principal = 200
        await view.submit()
        expect(send).toHaveBeenCalledTimes(2)
        expect(view.payload(send.mock.calls[1]!)[kind === 'Template' ? 'amount' : 'principal']).toBe(200)
        expect(view.payload(send.mock.calls[1]!).idempotency_key).not.toBe(original.key)
        expect(view.isOpen()).toBe(false)
      })

      it.each([400, 422, 404])(`clears a first rejection (%s) arriving after ${exit}, allowing a corrected new intent`, async status => {
        const session = storage(), response = deferred()
        const storageKey = `personal-ledger:${kind.toLowerCase()}-creation-write:v1:7`
        const send = vi.fn().mockImplementationOnce(() => response.promise).mockResolvedValue({})
        let view = setup(send, session)
        await view.open(); view.edit()
        const first = view.submit(); await flushWork()
        expect(send).toHaveBeenCalledOnce()
        expect(JSON.parse(session.getItem(storageKey)!).attempt).toBe(1)
        if (exit === 'close') await view.close()
        else view.unmount()
        response.reject(Object.assign(Error('definitively rejected'), { status }))
        await first
        expect(session.getItem(storageKey)).toBeNull()
        expect(view.toast.error).not.toHaveBeenCalled()
        if (exit === 'unmount') view = setup(send, session)
        await view.open(true); view.edit()
        if (kind === 'Template') view.entry.applyForm.value.amount = '200'
        else view.entry.form.value.principal = 200
        await view.submit()
        expect(view.payload(send.mock.calls[1]!)[kind === 'Template' ? 'amount' : 'principal']).toBe(200)
        expect(view.payload(send.mock.calls[1]!).idempotency_key).not.toBe(view.payload(send.mock.calls[0]!).idempotency_key)
        expect(view.isOpen()).toBe(false)
      })
      it('retains a definitively rejected first attempt if rejection lands mid-restore after unmount', async () => {
        const session = storage(), response = deferred(), reopenProfile = deferred<{ id: number }>()
        const storageKey = `personal-ledger:${kind.toLowerCase()}-creation-write:v1:7`
        const send = vi.fn().mockImplementationOnce(() => response.promise).mockResolvedValue({})
        let view = setup(send, session)
        await view.open(); view.edit()
        const first = view.submit(); await flushWork()
        const original = JSON.parse(session.getItem(storageKey)!)
        view.unmount()
        let pauseNextRestore = false
        const profile = vi.fn(() => {
          if (pauseNextRestore) {
            pauseNextRestore = false
            return reopenProfile.promise
          }
          return Promise.resolve({ id: 7 })
        })
        view = setup(send, session, profile)
        await view.entry.writeState.restore()
        await flushWork()
        expect(view.entry.writeState.pending.value?.key).toBe(original.key)
        pauseNextRestore = true
        const reopening = view.open()
        await flushWork()
        response.reject(Object.assign(Error('definitively rejected'), { status: 400 }))
        await first
        reopenProfile.resolve({ id: 7 })
        await reopening
        expect(session.getItem(storageKey)).toBeNull()
        expect(view.entry.writeState.pending.value).toBeNull()
        expect(view.entry.writeState.locked.value).toBe(false)
        expect(view.entry.writeState.error.value).toContain('definitively rejected')
        if (kind === 'Template') {
          expect(view.entry.applyForm.value.transaction_date).toBe('2026-10-31T08:30')
          view.entry.applyForm.value.amount = '200'
        } else {
          expect(view.entry.form.value.contact_name).toBe('测试借款人')
          expect(view.entry.form.value.lend_date).toBe('2026-10-31T08:30')
          view.entry.form.value.principal = 200
        }
        await view.submit()
        expect(send).toHaveBeenCalledTimes(2)
        expect(view.payload(send.mock.calls[1]!)[kind === 'Template' ? 'amount' : 'principal']).toBe(200)
        expect(view.payload(send.mock.calls[1]!).idempotency_key).not.toBe(original.key)
        expect(view.isOpen()).toBe(false)
      })
    }

    it('keeps an unknown intent when storage disappears without an explicit rejection', async () => {
      const session = storage()
      const send = vi.fn().mockRejectedValueOnce(Error('unknown'))
        .mockRejectedValueOnce(Object.assign(Error('later invalid'), { status: 400 })).mockResolvedValue({})
      const view = setup(send, session)
      await view.open(); view.edit(); await view.submit()
      session.removeItem(`personal-ledger:${kind.toLowerCase()}-creation-write:v1:7`)
      if (kind === 'Template') view.entry.applyForm.value.amount = '200'
      else view.entry.form.value.principal = 200
      await view.submit()
      expect(view.entry.writeState.locked.value).toBe(true)
      expect(view.entry.writeState.pending.value.attempt).toBe(2)
      await view.submit()
      expect(send).toHaveBeenCalledTimes(3)
      expect(JSON.stringify(send.mock.calls[1])).toBe(JSON.stringify(send.mock.calls[0]))
      expect(JSON.stringify(send.mock.calls[2])).toBe(JSON.stringify(send.mock.calls[0]))
    })

    it.each(['owner', 'kind'] as const)('does not invalidate another %s with the same key and attempt', async boundary => {
      const session = storage(), response = deferred()
      const send = vi.fn().mockImplementationOnce(() => response.promise)
      const original = setup(send, session)
      await original.open(); original.edit()
      const first = original.submit(); await flushWork()
      const originalKey = `personal-ledger:${kind.toLowerCase()}-creation-write:v1:7`
      const originalRecord = JSON.parse(session.getItem(originalKey)!)
      original.unmount()
      const otherKind = boundary === 'kind' ? kind === 'Template' ? 'Lending' : 'Template' : kind
      const otherOwner = boundary === 'owner' ? 8 : 7
      const otherKey = `personal-ledger:${otherKind.toLowerCase()}-creation-write:v1:${otherOwner}`
      const other = { ...originalRecord, kind: otherKind.toLowerCase(), userId: otherOwner,
        templateID: 'other-template', templateName: '另一模板',
        payload: { idempotency_key: originalRecord.key, amount: 42, transaction_date: '2026-11-01',
          type: 'borrow_in', contact_name: '另一个人', principal: 42, lend_date: '2026-11-01' } }
      session.setItem(otherKey, JSON.stringify(other))
      const recovered = setup(vi.fn(), session, vi.fn().mockResolvedValue({ id: otherOwner }), otherKind)
      await recovered.open()
      const pending = recovered.entry.writeState.pending.value
      expect(pending.key).toBe(originalRecord.key)
      expect(pending.attempt).toBe(1)
      response.reject(Object.assign(Error('rejected for original scope'), { status: 400 })); await first
      expect(session.getItem(originalKey)).toBeNull()
      expect(session.getItem(otherKey)).toBe(JSON.stringify(other))
      expect(recovered.entry.writeState.pending.value).toBe(pending)
      expect(recovered.entry.writeState.locked.value).toBe(true)
    })

    it.each([422, 404])('does not unlock a previous unknown result when a later retry returns %s', async status => {
      const session = storage()
      const send = vi.fn().mockRejectedValueOnce(Error('response lost'))
        .mockRejectedValueOnce(Object.assign(Error('later rejection'), { status })).mockResolvedValue({})
      const original = setup(send, session)
      await original.open(); original.edit(); await original.submit(); await original.submit()
      original.unmount()
      const recovered = setup(send, session)
      await recovered.open(true); recovered.edit(); await recovered.submit()
      expect(send).toHaveBeenCalledTimes(3)
      expect(JSON.stringify(send.mock.calls[2])).toBe(JSON.stringify(send.mock.calls[0]))
    })

    it.each([400, 422, 404])('cannot clear a new key when the first attempt later returns %s', async status => {
      const session = storage(), old = deferred(), latest = deferred()
      const send = vi.fn().mockImplementationOnce(() => old.promise)
        .mockRejectedValueOnce(Object.assign(Error('explicit conflict'), { status: 409, code: 40903 }))
        .mockImplementationOnce(() => latest.promise)
      const view = setup(send, session)
      await view.open(); view.edit()
      const first = view.submit(); await flushWork()
      await view.close(); await view.open(); await view.submit()
      view.finishConfirmation()
      expect(view.isOpen()).toBe(false)
      await view.open(true); view.edit()
      const current = view.submit(); await flushWork()
      expect(send).toHaveBeenCalledTimes(3)
      expect(view.payload(send.mock.calls[2]!).idempotency_key).not.toBe(view.payload(send.mock.calls[0]!).idempotency_key)
      const storageKey = `personal-ledger:${kind.toLowerCase()}-creation-write:v1:7`
      const newRecord = session.getItem(storageKey)
      view.toast.error.mockClear()
      old.reject(Object.assign(Error('old rejected'), { status })); await first
      expect(session.getItem(storageKey)).toBe(newRecord)
      expect(view.toast.error).not.toHaveBeenCalled()
      expect(view.isOpen()).toBe(true)
      latest.resolve({}); await current
      expect(view.isOpen()).toBe(false)
    })

    it('blocks sending when session storage cannot persist the first intent', async () => {
      const send = vi.fn().mockResolvedValue({})
      const view = setup(send, { ...storage(), setItem() { throw Error('quota') } })
      await view.open(); view.edit(); await view.submit()
      expect(send).not.toHaveBeenCalled()
      expect(view.isOpen()).toBe(true)
    })

    it('keeps the original identity when confirmation cleanup fails', async () => {
      const session = storage()
      let fail = true
      const send = vi.fn().mockResolvedValue({ id: 'saved' })
      const view = setup(send, { ...session, removeItem(key: string) { if (fail) throw Error('storage unavailable'); session.removeItem(key) } })
      await view.open(); view.edit(); await view.submit()
      expect(view.isOpen()).toBe(true)
      fail = false
      await view.close(); await view.open(true); view.edit(); await view.submit()
      expect(JSON.stringify(send.mock.calls[1])).toBe(JSON.stringify(send.mock.calls[0]))
      expect(view.isOpen()).toBe(false)
    })

    it('does not send until the authenticated owner is known', async () => {
      const send = vi.fn().mockResolvedValue({})
      const view = setup(send, storage(), vi.fn().mockRejectedValue(Error('profile unavailable')))
      await view.open(); view.edit(); await view.submit()
      expect(send).not.toHaveBeenCalled()
    })

    it('blocks an open dialog after the authenticated user changes', async () => {
      const send = vi.fn().mockResolvedValue({})
      let authenticatedUser = 7
      const profile = vi.fn(async () => ({ id: authenticatedUser }))
      const view = setup(send, storage(), profile)
      await view.open()
      view.edit()
      authenticatedUser = 8
      await view.submit()
      expect(send).not.toHaveBeenCalled()
      expect(view.isOpen()).toBe(true)
      await view.close(); await view.open(); view.edit(); await view.submit()
      expect(send).toHaveBeenCalledOnce()
    })

    it('blocks new writes when the saved confirmation is unreadable', async () => {
      const send = vi.fn().mockResolvedValue({})
      const session = storage()
      session.setItem(`personal-ledger:${kind.toLowerCase()}-creation-write:v1:7`, '{broken')
      const view = setup(send, session)
      await view.open(); view.edit(); await view.submit()
      expect(send).not.toHaveBeenCalled()
      expect(view.isOpen()).toBe(true)
    })

    it('persists the attempt before sending and retains the staged intent when that save fails', async () => {
      const session = storage()
      let saves = 0
      const send = vi.fn().mockResolvedValue({})
      const view = setup(send, { ...session, setItem(key, value) {
        saves += 1
        if (saves === 2) throw Error('quota on attempt')
        session.setItem(key, value)
      } })
      await view.open(); view.edit(); await view.submit()
      expect(send).not.toHaveBeenCalled()
      const staged = JSON.parse(session.getItem(`personal-ledger:${kind.toLowerCase()}-creation-write:v1:7`)!)
      expect(staged.attempt).toBe(0)
      await view.close(); await view.open(true); await view.submit()
      expect(JSON.stringify(view.payload(send.mock.calls[0]!))).toBe(JSON.stringify(staged.payload))
    })

    it('ignores a stale success in the reopened dialog and reconfirms the same key even after storage was cleared', async () => {
      const old = deferred()
      const send = vi.fn().mockImplementationOnce(() => old.promise).mockResolvedValue({})
      const view = setup(send)
      await view.open(); view.edit()
      const first = view.submit(); await flushWork()
      await view.close(); await view.open(true)
      old.resolve({}); await first
      expect(view.isOpen()).toBe(true)
      expect(view.toast.success).not.toHaveBeenCalled()
      expect(view.notify).toHaveBeenCalledOnce()
      await view.submit()
      expect(JSON.stringify(send.mock.calls[1])).toBe(JSON.stringify(send.mock.calls[0]))
      expect(view.isOpen()).toBe(false)
    })

    it('isolates pending requests between authenticated users', async () => {
      const session = storage()
      const send = vi.fn().mockRejectedValueOnce(Error('unknown')).mockResolvedValue({})
      const first = setup(send, session)
      await first.open(); first.edit(); await first.submit(); first.unmount()
      const other = setup(send, session, vi.fn().mockResolvedValue({ id: 8 }))
      await other.open(true); other.edit(); await other.submit(); other.unmount()
      const original = setup(send, session)
      await original.open(true); original.edit(); await original.submit()
      expect(viewKey(send.mock.calls[1]!)).not.toBe(viewKey(send.mock.calls[0]!))
      expect(JSON.stringify(send.mock.calls[2])).toBe(JSON.stringify(send.mock.calls[0]))
      function viewKey(call: any[]) { return call[kind === 'Template' ? 1 : 0].idempotency_key }
    })

    it.each([400, 422, 404])('preserves a higher attempt and suppresses stale response UI after a late first %s', async status => {
      const session = storage()
      const old = deferred(), current = deferred()
      const send = vi.fn().mockImplementationOnce(() => old.promise).mockImplementationOnce(() => current.promise)
      const view = setup(send, session)
      await view.open(); view.edit()
      const first = view.submit(); await flushWork()
      await view.close(); await view.open(true)
      const second = view.submit(); await flushWork()
      expect(send).toHaveBeenCalledTimes(2)
      const storageKey = `personal-ledger:${kind.toLowerCase()}-creation-write:v1:7`
      const currentRecord = session.getItem(storageKey)
      expect(JSON.parse(currentRecord!).attempt).toBe(2)
      old.reject(Object.assign(Error('late rejection'), { status }))
      await first
      expect(session.getItem(storageKey)).toBe(currentRecord)
      const duplicate = view.submit(); await flushWork()
      expect(send).toHaveBeenCalledTimes(2)
      expect(view.toast.error).not.toHaveBeenCalled()
      current.resolve({}); await Promise.all([second, duplicate])
      expect(JSON.stringify(send.mock.calls[1])).toBe(JSON.stringify(send.mock.calls[0]))
      expect(view.isOpen()).toBe(false)
    })
  })
}
