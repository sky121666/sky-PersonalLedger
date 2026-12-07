import { currentQueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { createIdempotencyKey } from '@/utils/formSubmission'
import { fileApi } from '@/modules/transactions/fileApi'
import { toast } from '@/composables/useToast'
import type { DraftFile } from './drafts'
import { requireTransactionOwner } from './identity'

interface DraftUploadContext {
  category: 'transactions' | 'lendings' | 'reminders'
  refId: string
  limit: number
  files: () => DraftFile[]
  paths: () => string[]
  current: () => boolean
  persist: (files: DraftFile[]) => Promise<void>
  update: (paths: string[]) => void
}

export async function uploadTransactionDraftFiles(selected: File[], context: DraftUploadContext) {
  const identity = { ...requireTransactionOwner(currentQueryIdentity()) }
  const current = () => context.current() && JSON.stringify(identity) === JSON.stringify(currentQueryIdentity())
  let queue = [...context.files()]
  const requested: string[] = []
  for (const file of selected) {
    let entry = queue.find(item => item.name === file.name && item.type === file.type
      && item.lastModified === file.lastModified && item.blob.size === file.size)
    if (!entry) {
      if (context.paths().length + queue.filter(item => item.status !== 'uploaded').length >= context.limit) {
        toast.warning(`最多 ${context.limit} 个文件，请先移除不需要的附件`)
        break
      }
      entry = {
        id: createIdempotencyKey(), name: file.name, type: file.type, lastModified: file.lastModified,
        blob: file, path: '', status: 'pending',
      }
      queue.push(entry)
    }
    if (entry.status !== 'uploaded') requested.push(entry.id)
  }
  await context.persist(queue)
  for (const id of requested) {
    if (!current()) break
    const entry = context.files().find(item => item.id === id)
    if (!entry) continue
    const data = new FormData()
    data.append('file', new File([entry.blob], entry.name, { type: entry.type, lastModified: entry.lastModified }))
    data.append('category', context.category)
    data.append('ref_id', context.refId)
    try {
      const result = await fileApi.upload(data, sessionRequestOptions(identity))
      if (!current()) break
      if (!result.path) throw Error('上传响应缺少附件路径')
      queue = context.files().map(item => item.id === id ? { ...item, path: result.path, status: 'uploaded' } : item)
      await context.persist(queue)
      if (current() && context.files().some(item => item.id === id && item.path === result.path)) {
        context.update([...new Set([...context.paths(), result.path])])
      }
    } catch {
      if (!current()) break
      queue = context.files().map(item => item.id === id && item.status !== 'uploaded' ? { ...item, status: 'failed' } : item)
      await context.persist(queue)
      toast.error(`${entry.name} 上传未完成，文件已保留在草稿中，可重试`)
    }
  }
}
