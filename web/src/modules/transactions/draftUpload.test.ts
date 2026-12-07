import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSessionPort } from '@/platform/session/port'
import { fileApi } from '@/modules/transactions/fileApi'
import { deferred } from '@/test/componentScript'
import type { DraftFile } from './drafts'
import { uploadTransactionDraftFiles } from './draftUpload'

vi.mock('@/modules/transactions/fileApi', () => ({ fileApi: { upload: vi.fn() } }))
vi.mock('@/composables/useToast', () => ({ toast: { error: vi.fn(), warning: vi.fn() } }))
afterEach(() => vi.mocked(fileApi.upload).mockReset())

function uploadContext() {
  const session = { userId: 7 as number | null, sessionGeneration: 2, accessToken: 'fixture', refresh: async () => false, clearSession() {}, onExpired() {} }
  bindSessionPort(session)
  let files: DraftFile[] = []
  let paths: string[] = []
  const persist = vi.fn(async (next: DraftFile[]) => { files = next })
  const context = {
    category: 'transactions' as const, refId: 'transaction-1', limit: 5,
    files: () => files, paths: () => paths, current: () => true, persist,
    update: (next: string[]) => { paths = next },
  }
  return { session, context, persist }
}

describe('transaction draft attachment coordination', () => {
  it('stores the original bytes before the HTTP upload and retains them after success', async () => {
    const fixture = uploadContext()
    const file = new File(['original bytes'], 'receipt.pdf', { type: 'application/pdf', lastModified: 123 })
    vi.mocked(fileApi.upload).mockImplementation(async data => {
      expect(fixture.persist).toHaveBeenCalledTimes(1)
      expect(await fixture.context.files()[0]!.blob.text()).toBe('original bytes')
      expect(await (data.get('file') as File).text()).toBe('original bytes')
      expect(data.get('category')).toBe('transactions')
      expect(data.get('ref_id')).toBe('transaction-1')
      return { path: 'receipt.pdf' } as any
    })
    await uploadTransactionDraftFiles([file], fixture.context)
    expect(fixture.context.paths()).toEqual(['receipt.pdf'])
    expect(fixture.context.files()[0]!.status).toBe('uploaded')
    expect(await fixture.context.files()[0]!.blob.text()).toBe('original bytes')
    expect(vi.mocked(fileApi.upload).mock.calls[0]![1]).toEqual(expect.objectContaining({ _sessionGeneration: 2 }))
  })

  it('does not upload bytes that could not be made durable', async () => {
    const fixture = uploadContext()
    fixture.persist.mockRejectedValueOnce(Error('quota'))
    await expect(uploadTransactionDraftFiles([new File(['kept'], 'receipt.pdf')], fixture.context)).rejects.toThrow('quota')
    expect(fileApi.upload).not.toHaveBeenCalled()
  })

  it('does not attach an old-session reply or continue the next upload after ownership changes', async () => {
    const fixture = uploadContext()
    const result = deferred<any>()
    vi.mocked(fileApi.upload).mockReturnValue(result.promise)
    const work = uploadTransactionDraftFiles([new File(['one'], 'one.pdf'), new File(['two'], 'two.pdf')], fixture.context)
    await vi.waitFor(() => expect(fileApi.upload).toHaveBeenCalledTimes(1))
    fixture.session.sessionGeneration++
    fixture.session.userId = 8
    result.resolve({ path: 'old-owner.pdf' })
    await work
    expect(fileApi.upload).toHaveBeenCalledTimes(1)
    expect(fixture.context.paths()).toEqual([])
    expect(fixture.context.files().every(file => file.status === 'pending')).toBe(true)
  })

  it('blocks an unknown owner before persisting or dispatching', async () => {
    const fixture = uploadContext()
    fixture.session.userId = null
    await expect(uploadTransactionDraftFiles([new File(['kept'], 'receipt.pdf')], fixture.context)).rejects.toThrow('用户')
    expect(fileApi.upload).not.toHaveBeenCalled()
    expect(fixture.persist).not.toHaveBeenCalled()
  })
})
