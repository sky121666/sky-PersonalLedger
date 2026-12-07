import axios, { type AxiosRequestConfig, type InternalAxiosRequestConfig } from 'axios'

export const requests: InternalAxiosRequestConfig[] = []
let responseBody: unknown = { code: 0, message: 'ok' }

const transport = axios.create({
  adapter: async config => {
    requests.push(config)
    return { data: responseBody, status: 200, statusText: 'OK', headers: {}, config }
  }
})

export function resetTransport(body: unknown = { code: 0, message: 'ok' }): void {
  requests.length = 0
  responseBody = body
}

export async function generatedRequest<T>(config: AxiosRequestConfig, options?: AxiosRequestConfig): Promise<T> {
  const response = await transport.request<T>({ ...config, ...options })
  return response.data
}
