import type { AxiosRequestConfig } from 'axios'
import { uploadFile, uploadAvatar, deleteFile, downloadFile } from '@/contracts/generated/ledger'
import type { UploadResult as UploadResultDto, UploadFileRequest } from '@/contracts/generated/model'

export type UploadResult = Pick<UploadResultDto, 'url' | 'path' | 'filename' | 'size'> & Partial<Pick<UploadResultDto, 'id' | 'mime_type'>>

function filenameFromPath(path: string): string {
  return path.split('/').pop() || 'attachment'
}

function uploadBlob(data: FormData) {
  const file = data.get('file')
  if (!file || typeof file === 'string') throw Error('请选择需要上传的文件')
  return file
}

export const fileApi = {
  async upload(data: FormData, config?: AxiosRequestConfig): Promise<UploadResult> {
    const category = data.get('category')
    const refId = data.get('ref_id')
    if (typeof category !== 'string' || !['transactions', 'lendings', 'reminders'].includes(category)
      || typeof refId !== 'string' || !refId) throw Error('附件归属尚未确认，未发送上传请求')
    return (await uploadFile({
      file: uploadBlob(data), category: category as UploadFileRequest['category'], ref_id: refId,
    }, config)).data
  },

  async uploadAvatar(data: FormData): Promise<UploadResult> {
    return (await uploadAvatar({ file: uploadBlob(data) })).data
  },

  async delete(path: string, config?: AxiosRequestConfig): Promise<{ message: string }> {
    return (await deleteFile({ path }, config)).data
  },

  async previewObjectUrl(path: string, config?: AxiosRequestConfig): Promise<string> {
    const blob = await downloadFile({ path }, config)
    return URL.createObjectURL(blob)
  },

  async download(path: string, config?: AxiosRequestConfig): Promise<void> {
    const blob = await downloadFile({ path }, config)
    const objectUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = objectUrl
    link.download = filenameFromPath(path)
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(objectUrl)
  }
}
