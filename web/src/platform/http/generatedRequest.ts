import type { AxiosRequestConfig } from 'axios'
import client from './client'

export async function generatedRequest<T>(config: AxiosRequestConfig, options?: AxiosRequestConfig): Promise<T> {
  const response = await client.request<T>({ ...config, ...options })
  return response.data
}
