import type { AxiosRequestConfig } from 'axios'
import { z } from 'zod'
import {
  createCategory,
  deleteCategory,
  getCategory,
  listCategories,
  updateCategory,
} from '@/contracts/generated/ledger'
import {
  IncomeExpenseType,
  DeleteCategoryResponseDataAction,
  type Category as CategoryDto,
  type CreateCategoryRequest,
  type UpdateCategoryRequest,
  type DeleteCategoryResponseData,
} from '@/contracts/generated/model'

export type Category = Omit<CategoryDto, 'user_id' | 'created_at' | 'updated_at'>
export type CreateCategoryParams = CreateCategoryRequest
export type UpdateCategoryParams = UpdateCategoryRequest
export type DeleteCategoryResult = DeleteCategoryResponseData

const categorySchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  type: z.enum(IncomeExpenseType),
  icon: z.string(),
  color: z.string(),
  is_system: z.boolean().optional(),
  sort_order: z.number().int().optional(),
})
const deletionSchema = z.union([
  z.object({ action: z.enum(DeleteCategoryResponseDataAction) }),
  z.strictObject({}),
]).nullish()

function categoryResponseData<Response extends { data?: unknown }>(wire: Response, data: z.ZodType): Response['data'] {
  const result = z.object({ code: z.literal(0), message: z.string().optional(), data }).safeParse(wire)
  if (!result.success) throw Error('分类响应格式异常，请刷新后重试。')
  return wire.data
}

export const categoryApi = {
  async getList(type?: 'income' | 'expense', config?: AxiosRequestConfig): Promise<Category[]> {
    const wire = await listCategories({ type }, { ...config, params: { ...config?.params, type } })
    return categoryResponseData(wire, z.object({ list: z.array(categorySchema) })).list
  },

  async getById(id: string, config?: AxiosRequestConfig): Promise<Category> {
    return categoryResponseData(await getCategory(id, config), categorySchema)
  },

  async create(params: CreateCategoryParams): Promise<Category> {
    return categoryResponseData(await createCategory(params), categorySchema)
  },

  async update(id: string, params: UpdateCategoryParams): Promise<Category> {
    return categoryResponseData(await updateCategory(id, params), categorySchema)
  },

  async delete(id: string): Promise<DeleteCategoryResult | undefined> {
    const data = categoryResponseData(await deleteCategory(id), deletionSchema)
    return data?.action ? data : undefined
  }
}
