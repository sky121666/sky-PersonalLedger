import { afterEach, expect, it, vi } from 'vitest'
import { deleteRemovedAttachments } from './attachmentCleanup'
import { fileApi } from '@/modules/transactions/fileApi'

vi.mock('@/modules/transactions/fileApi', () => ({ fileApi: { delete: vi.fn() } }))

afterEach(() => vi.restoreAllMocks())

it('stops remaining attachment deletions after the submitting user session changes', async () => {
  let currentSession = true
  const remove = vi.spyOn(fileApi, 'delete').mockImplementation(async () => {
    currentSession = false
    return { message: 'deleted' }
  })
  await deleteRemovedAttachments('["first.pdf","second.pdf"]', '[]', () => currentSession)
  expect(remove.mock.calls.map(([path]) => path)).toEqual(['first.pdf'])
})

it('keeps the default cleanup and reports failed paths for existing callers', async () => {
  const remove = vi.spyOn(fileApi, 'delete').mockRejectedValueOnce(Error('failed')).mockResolvedValue({ message: 'deleted' })
  expect(await deleteRemovedAttachments('["first.pdf","second.pdf","kept.pdf"]', '["kept.pdf"]')).toEqual(['first.pdf'])
  expect(remove.mock.calls.map(([path]) => path)).toEqual(['first.pdf', 'second.pdf'])
})
