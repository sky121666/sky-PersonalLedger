import type { AxiosRequestConfig } from 'axios'
import { z } from 'zod'
import { createTag, deleteTag, getTag, listTags, updateTag } from '@/contracts/generated/ledger'
import type { SaveTagRequest, Tag as TagDto } from '@/contracts/generated/model'

export type Tag = TagDto
export type CreateTagRequest = SaveTagRequest

const tagSchema = z.object({
  id: z.string().min(1),
  user_id: z.number().int().positive(),
  name: z.string(),
  color: z.string(),
  icon: z.string(),
  is_system: z.boolean(),
  used_count: z.number().int().nonnegative(),
  created_at: z.string(),
  updated_at: z.string(),
})

function tagResponseData<Response extends { data?: unknown }>(wire: Response, data: z.ZodType): Response['data'] {
  const result = z.object({ code: z.literal(0), message: z.string().optional(), data }).safeParse(wire)
  if (!result.success) throw Error('标签响应格式异常，请刷新后重试。')
  return wire.data
}

export const tagApi = {
  async list(config?: AxiosRequestConfig): Promise<Tag[]> {
    return tagResponseData(await listTags(config), z.array(tagSchema))
  },
  async getById(id: string, config?: AxiosRequestConfig): Promise<Tag> {
    return tagResponseData(await getTag(id, config), tagSchema)
  },
  async create(data: CreateTagRequest): Promise<Tag> {
    return tagResponseData(await createTag(data), tagSchema)
  },
  async update(id: string, data: CreateTagRequest): Promise<Tag> {
    return tagResponseData(await updateTag(id, data), tagSchema)
  },
  async delete(id: string): Promise<void> {
    tagResponseData(await deleteTag(id), z.null().optional())
  },
}
