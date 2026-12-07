import { fileApi } from '@/modules/transactions/fileApi'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import type { DraftFile } from './drafts'
import type { AxiosRequestConfig } from 'axios'

// An uploaded-but-uncommitted file may have been collected by the server.
// Re-upload only a confirmed missing file; outages and forbidden reads stop
// saving without changing attachment references.
export async function restoreDraftAttachments(targetId: string, images: string, files: DraftFile[], current: () => boolean, config?: AxiosRequestConfig) {
  let paths: string[] = images ? JSON.parse(images) : []
  const retained = [...files]
  for (let index = 0; index < retained.length; index++) {
    const file = retained[index]!
    if (file.status !== 'uploaded' || !file.path || !paths.includes(file.path)) continue
    if (!current()) throw Error('当前编辑已变化，附件恢复已停止')
    try {
      const url = await fileApi.previewObjectUrl(file.path, config)
      URL.revokeObjectURL(url)
    } catch (error) {
      if (error instanceof SessionUnavailableError) throw error
      if ((error as { status?: number }).status !== 404) throw Error('无法确认草稿附件是否可用，尚未保存交易，请稍后重试')
      if (!current()) throw Error('当前编辑已变化，附件恢复已停止')
      const data = new FormData()
      data.append('file', new File([file.blob], file.name, { type: file.type, lastModified: file.lastModified }))
      data.append('category', 'transactions')
      data.append('ref_id', targetId)
      const result = await fileApi.upload(data, config)
      if (!result.path) throw Error('附件上传响应缺少路径，尚未保存交易')
      paths = paths.map(path => path === file.path ? result.path : path)
      retained[index] = { ...file, path: result.path }
    }
  }
  return { images: JSON.stringify(paths), files: retained }
}
