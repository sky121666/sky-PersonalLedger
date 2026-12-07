import axios, {
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios'
import { getSessionPort } from '@/platform/session/port'
import { createRefreshCoordinator } from '@/utils/refreshCoordinator'
import { readRestoreResult, type RestoreResult } from './restoreResult'
import {
  decideTokenRefreshAction,
  decideUnauthorizedFallback
} from '@/utils/tokenRefreshPolicy'

const instance = axios.create({
  baseURL: '/api/v1',
  timeout: 10000,
  withCredentials: true,
  xsrfCookieName: 'ledger_csrf_token',
  xsrfHeaderName: 'X-CSRF-Token',
  headers: {
    'Content-Type': 'application/json'
  }
})

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
  _retry?: boolean
  _sessionGeneration?: number
}

const refreshCoordinators = new Map<number, ReturnType<typeof createRefreshCoordinator>>()

function requestError(message: string, status?: number, code?: unknown) {
  const error = new Error(message) as Error & { status?: number; code?: number }
  // Keep only the status needed by callers; never propagate config, headers or tokens.
  if (typeof status === 'number') error.status = status
  if (typeof code === 'number' && Number.isSafeInteger(code)) error.code = code
  return error
}

function responseError(message: string, status: number | undefined, data: any, config?: RetryableRequestConfig) {
  const error = requestError(message, status, data?.code) as Error & { restoreResult?: RestoreResult }
  if (config?.url === '/restore' && config.method === 'post') {
    const outcome = readRestoreResult(data?.data, config.headers.get('X-Restore-Operation-ID'))
    if (outcome) error.restoreResult = outcome
  }
  return error
}

function sessionChangedError() {
  return new Error('会话已变更，请重新操作')
}

function cancelledRequestError() {
  return Object.assign(new Error('请求已取消'), {
    name: 'CanceledError', code: 'ERR_CANCELED', __CANCEL__: true,
  })
}

instance.interceptors.request.use(
  (config) => {
    const authStore = getSessionPort()
    const request = config as RetryableRequestConfig
    if (request._sessionGeneration !== undefined && request._sessionGeneration !== authStore.sessionGeneration) {
      throw sessionChangedError()
    }
    request._sessionGeneration = authStore.sessionGeneration
    if (authStore.accessToken) {
      config.headers.Authorization = `Bearer ${authStore.accessToken}`
    }
    return config
  },
  (error) => { throw error },
  { synchronous: true }
)

instance.interceptors.response.use(
  (response: AxiosResponse) => {
    const config = response.config as RetryableRequestConfig
    // Logout deliberately invalidates its own local session immediately.
    if (config._sessionGeneration !== getSessionPort().sessionGeneration && !config.url?.endsWith('/auth/logout')) {
      return Promise.reject(sessionChangedError())
    }
    if (response.config.responseType === 'blob') {
      return response
    }
    const data = response.data
    if (config.method === 'get' && config.url === '/backup' && data && typeof data === 'object' && !('code' in data)) {
      return response
    }
    if (data.code !== 0) {
      return Promise.reject(responseError(data.message || 'Request failed', response.status, data, config))
    }
    return response
  },
  async (error) => {
    const originalRequest = error.config as RetryableRequestConfig | undefined
    const authStore = getSessionPort()
    const generation = originalRequest?._sessionGeneration
    if (generation !== undefined && generation !== authStore.sessionGeneration) {
      return Promise.reject(sessionChangedError())
    }
    if (axios.isCancel(error) || originalRequest?.signal?.aborted) {
      return Promise.reject(cancelledRequestError())
    }

    let data = error.response?.data
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
      try {
        data = JSON.parse(await data.text())
      } catch {
        data = undefined
      }
      if (generation !== undefined && generation !== authStore.sessionGeneration) {
        return Promise.reject(sessionChangedError())
      }
      if (originalRequest?.signal?.aborted) return Promise.reject(cancelledRequestError())
    }

    // Handle 401 Unauthorized
    if (error.response?.status === 401) {
      const isSilentBootstrap = originalRequest?.headers.get('X-Session-Bootstrap') === '1'
      if (isSilentBootstrap) {
        return Promise.reject(requestError('未找到可恢复的浏览器会话', 401))
      }

      const refreshAction = originalRequest
        ? decideTokenRefreshAction({
            status: error.response.status,
            code: data?.code,
            requestUrl: originalRequest.url,
            alreadyRetried: originalRequest._retry,
            requestAuthorization: originalRequest.headers.get('Authorization'),
            currentAccessToken: authStore.accessToken
          })
        : 'reject'

      // Token expired, try refresh
      if (originalRequest && refreshAction !== 'reject') {
        originalRequest._retry = true

        if (refreshAction === 'retry-with-current-token' && authStore.accessToken) {
          originalRequest.headers.Authorization = `Bearer ${authStore.accessToken}`
          return instance(originalRequest)
        }

        let success = false
        try {
          const session = authStore.sessionGeneration
          let coordinator = refreshCoordinators.get(session)
          if (!coordinator) {
            coordinator = createRefreshCoordinator()
            refreshCoordinators.set(session, coordinator)
          }
          try {
            success = await coordinator.run(() => authStore.sessionGeneration === session
              ? authStore.refresh(false, () => authStore.onExpired())
              : Promise.resolve(false))
          } finally {
            if (refreshCoordinators.get(session) === coordinator) refreshCoordinators.delete(session)
          }
        } catch (refreshError) {
          if (generation !== authStore.sessionGeneration) return Promise.reject(sessionChangedError())
          if (originalRequest.signal?.aborted) return Promise.reject(cancelledRequestError())
          // A temporary refresh outage is not an authentication rejection.
          // Surface it without replaying the original operation or logging out.
          return Promise.reject(refreshError)
        }

        if (generation !== authStore.sessionGeneration) return Promise.reject(sessionChangedError())
        if (originalRequest.signal?.aborted) return Promise.reject(cancelledRequestError())
        if (success && authStore.accessToken) {
          originalRequest.headers.Authorization = `Bearer ${authStore.accessToken}`
          return instance(originalRequest)
        }
      }

      const fallback = decideUnauthorizedFallback({
        status: error.response.status,
        code: data?.code,
        requestUrl: originalRequest?.url
      })
      if (fallback.type === 'return-safe-error') {
        return Promise.reject(requestError(fallback.message, 401))
      }

      authStore.clearSession()
      authStore.onExpired()
      return Promise.reject(requestError('登录已过期，请重新登录', 401))
    }

    // Handle rate limiting (429)
    if (error.response?.status === 429) {
      const headerDelay = Number(error.response.headers?.['retry-after'])
      const bodyDelay = Number(data?.retry_after)
      const retryAfter = Number.isFinite(headerDelay) && headerDelay > 0
        ? Math.ceil(headerDelay)
        : Number.isFinite(bodyDelay) && bodyDelay > 0 ? Math.ceil(bodyDelay) : 60
      return Promise.reject(requestError(`请求过于频繁，请 ${retryAfter} 秒后再试`, 429))
    }

    // Handle API token error (403)
    if (error.response?.status === 403 && data?.code === 40300) {
      return Promise.reject(requestError('API Token 无效或缺失', 403))
    }

    const message = typeof data?.message === 'string' && data.message.trim()
      ? data.message
      : (error.response ? '请求失败' : '网络连接失败')
    return Promise.reject(responseError(message, error.response?.status, data, originalRequest))
  }
)

export default instance
