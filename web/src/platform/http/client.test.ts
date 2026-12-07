import { createPinia, setActivePinia } from 'pinia'
import { AxiosError, AxiosHeaders, type AxiosRequestConfig, type InternalAxiosRequestConfig } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { authApi } from '@/platform/session/api'
import { useAuthStore } from '@/stores/auth'
import router from '@/router'
import instance from './client'
import { generatedRequest } from './generatedRequest'
import { deferred, flushWork } from '@/test/componentScript'
import { connectTestSession } from '@/test/session'

vi.mock('@/platform/session/api', () => ({ authApi: { login: vi.fn(), refresh: vi.fn(), logout: vi.fn() } }))
vi.mock('@/router', () => ({ default: { replace: vi.fn() } }))
connectTestSession()

const get = <Value = unknown>(url: string, options?: AxiosRequestConfig) =>
  generatedRequest<{ data: Value }>({ url, method: 'GET' }, options).then(response => response.data)
const post = (url: string, data: unknown, options?: AxiosRequestConfig) =>
  generatedRequest({ url, method: 'POST', data }, options)
const getRaw = (url: string) => instance.get<Blob>(url, { responseType: 'blob' })

describe('wire transport boundary', () => {
  beforeEach(() => { setActivePinia(createPinia()) })

  it('keeps the wire envelope and HTTP status for generated clients', async () => {
    instance.defaults.adapter = async config => ({
      data: { code: 0, data: { list: [] } },
      config, status: 200, statusText: 'OK', headers: new AxiosHeaders(),
    })
    expect(await instance.get('/accounts')).toMatchObject({
      status: 200, data: { code: 0, data: { list: [] } },
    })
    expect(await get('/accounts')).toEqual({ list: [] })
  })
})

describe('download authentication and cancellation', () => {
  beforeEach(() => { setActivePinia(createPinia()); vi.clearAllMocks() })

  it.each([true, false])('preserves cancellation while waiting for a %s refresh result', async success => {
    const auth = useAuthStore()
    auth.accessToken = 'expired-token'
    const refresh = deferred<{ access_token: string; expires_in: number }>()
    vi.mocked(authApi.refresh).mockReturnValue(refresh.promise)
    const controller = new AbortController()
    const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => {
      throw new AxiosError('expired', '401', config, undefined, {
        data: { code: 40102 }, config, status: 401, statusText: 'Unauthorized', headers: new AxiosHeaders(),
      })
    })
    instance.defaults.adapter = adapter
    const pending = get('/accounts', { signal: controller.signal }).catch(error => error)
    await vi.waitFor(() => expect(authApi.refresh).toHaveBeenCalledTimes(1))
    controller.abort()
    if (success) refresh.resolve({ access_token: 'renewed-token', expires_in: 900 })
    else refresh.reject(Object.assign(new Error('temporarily unavailable'), { status: 503 }))
    const error = await pending
    expect(error).toMatchObject({ name: 'CanceledError', code: 'ERR_CANCELED', __CANCEL__: true })
    expect(adapter).toHaveBeenCalledTimes(1)
    expect(router.replace).not.toHaveBeenCalled()
  })

  it('renews an expired access session from a JSON Blob error before retrying its download', async () => {
    const auth = useAuthStore()
    auth.accessToken = 'expired-token'
    const generation = auth.sessionGeneration
    vi.mocked(authApi.refresh).mockResolvedValue({ access_token: 'renewed-token', expires_in: 900 })
    instance.defaults.adapter = async config => {
      if (config.headers.get('Authorization') !== 'Bearer renewed-token') {
        throw new AxiosError('expired', '401', config, undefined, {
          data: new Blob(['{"code":40102,"message":"expired"}'], { type: 'application/json' }),
          config, status: 401, statusText: 'Unauthorized', headers: new AxiosHeaders(),
        })
      }
      return { data: new Blob(['amount\\n12.34']), config, status: 200, statusText: 'OK', headers: new AxiosHeaders() }
    }
    const download = await getRaw('/export/csv')
    expect(await download.data.text()).toBe('amount\\n12.34')
    expect(auth.accessToken).toBe('renewed-token')
    expect(auth.sessionGeneration).toBe(generation)
    expect(authApi.refresh).toHaveBeenCalledTimes(1)
    expect(router.replace).not.toHaveBeenCalled()
  })

  it('exposes a safe cancellation identity without leaking the Axios request', async () => {
    const controller = new AbortController()
    controller.abort()
    const adapter = vi.fn()
    instance.defaults.adapter = adapter
    const error = await get('/accounts', { signal: controller.signal }).catch(error => error)
    expect(error).toMatchObject({ name: 'CanceledError', code: 'ERR_CANCELED', __CANCEL__: true })
    for (const key of ['config', 'headers', 'response', 'request']) expect(error).not.toHaveProperty(key)
    expect(adapter).not.toHaveBeenCalled()
    expect(authApi.refresh).not.toHaveBeenCalled()
    expect(router.replace).not.toHaveBeenCalled()
  })
})

describe('request rate limiting', () => {
  beforeEach(() => { setActivePinia(createPinia()) })
  it.each([
    [{}, { retry_after: 1800 }, 1800],
    [{ 'retry-after': '90' }, { retry_after: 1800 }, 90],
    [{ 'retry-after': 'invalid' }, { retry_after: 1800 }, 1800],
    [{}, {}, 60],
  ])('uses a valid header or legacy body delay', async (headers, data, seconds) => {
    instance.defaults.adapter = config => Promise.reject(new AxiosError('limited', '429', config, undefined, {
      status: 429, statusText: 'Too Many Requests', config, data, headers: new AxiosHeaders(headers),
    }))
    await expect(get('/test')).rejects.toThrow(`请求过于频繁，请 ${seconds} 秒后再试`)
  })
})

describe('safe HTTP error status', () => {
  beforeEach(() => { setActivePinia(createPinia()) })

  it('retains a numeric business conflict code without exposing transport data', async () => {
    instance.defaults.adapter = config => Promise.reject(new AxiosError('conflict', '409', config, undefined, {
      status: 409, statusText: 'Conflict', config,
      data: { code: 40903, message: 'idempotency conflict' }, headers: new AxiosHeaders(),
    }))
    await expect(get('/test')).rejects.toMatchObject({ status: 409, code: 40903 })
  })

  it.each([400, 409, 429, 500])('preserves status %s without exposing request headers or response objects', async status => {
    instance.defaults.adapter = config => Promise.reject(new AxiosError('failure', String(status), config, undefined, {
      status, statusText: 'Failure', config, data: { message: 'request rejected' }, headers: new AxiosHeaders(),
    }))
    const error = await get('/test').catch(error => error)
    expect(error).toMatchObject({ status })
    expect(error).not.toHaveProperty('config')
    expect(error).not.toHaveProperty('response')
    expect(error).not.toHaveProperty('headers')
  })

  it('does not invent an HTTP status for network failures', async () => {
    instance.defaults.adapter = config => Promise.reject(new AxiosError('network failure', 'ERR_NETWORK', config))
    const error = await get('/test').catch(error => error)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toHaveProperty('status')
  })
})

describe('safe restore error result', () => {
  beforeEach(() => { setActivePinia(createPinia()) })
  const id = '11111111-1111-4111-8111-111111111111'
  it.each([400, 413, 503])('retains only matching restore outcome on HTTP %s', async status => {
    instance.defaults.adapter = config => Promise.reject(new AxiosError('failure', String(status), config, undefined, {
      status, statusText: 'Failure', config, headers: new AxiosHeaders(), data: {
        code: 41300, message: '拒绝文件', data: { operation_id: id, state: 'not_committed', warnings: ['旧文件'], token: 'synthetic-private', config: {} },
      },
    }))
    const error = await post('/restore', {}, { headers: { 'X-Restore-Operation-ID': id } }).catch(e => e)
    expect(error).toHaveProperty('restoreResult', { operation_id: id, state: 'not_committed', warnings: ['旧文件'] })
    expect(error).not.toHaveProperty('response'); expect(error).not.toHaveProperty('config')
    const wrong = await post('/restore', {}, { headers: { 'X-Restore-Operation-ID': 'another' } }).catch(e => e)
    expect(wrong).not.toHaveProperty('restoreResult')
    const unrelated = await post('/other', {}, { headers: { 'X-Restore-Operation-ID': id } }).catch(e => e)
    expect(unrelated).not.toHaveProperty('restoreResult')
  })
})

describe('blob HTTP errors', () => {
  beforeEach(() => { setActivePinia(createPinia()); vi.clearAllMocks() })

  function failBackup(data: Blob) {
    instance.defaults.adapter = config => Promise.reject(new AxiosError('backup failure', 'ERR_BAD_REQUEST', config, undefined, {
      status: 409, statusText: 'Conflict', config, data, headers: new AxiosHeaders(),
    }))
  }

  it('preserves a JSON blob message and status without exposing transport details', async () => {
    failBackup(new Blob([JSON.stringify({
      message: 'Backup attachments are missing',
      config: { private: true }, headers: { private: true }, response: { private: true },
    })], { type: 'application/json' }))

    const error = await get('/backup', { responseType: 'blob' }).catch(error => error)
    expect(error).toBeInstanceOf(Error)
    expect(error).toMatchObject({ message: 'Backup attachments are missing', status: 409 })
    expect(error).not.toHaveProperty('config')
    expect(error).not.toHaveProperty('headers')
    expect(error).not.toHaveProperty('response')
  })

  it.each(['not JSON', 'null', '{"message":{"private":true}}', '{"message":""}', '{"message":"   "}'])(
    'falls back safely for an invalid blob body: %s', async body => {
      failBackup(new Blob([body], { type: 'application/json' }))
      await expect(get('/backup', { responseType: 'blob' })).rejects.toMatchObject({ message: '请求失败', status: 409 })
    },
  )

  it('falls back safely when the blob cannot be read', async () => {
    const data = new Blob()
    vi.spyOn(data, 'text').mockRejectedValue(new Error('private read failure'))
    failBackup(data)
    await expect(get('/backup', { responseType: 'blob' })).rejects.toMatchObject({ message: '请求失败', status: 409 })
  })

  it.each(['resolved', 'rejected'] as const)('discards old-session details when blob reading is %s', async outcome => {
    const text = deferred<string>()
    void text.promise.catch(() => {})
    const data = new Blob()
    vi.spyOn(data, 'text').mockReturnValue(text.promise)
    failBackup(data)
    const store = useAuthStore()
    const reading = get('/backup', { responseType: 'blob' }).catch(error => error)
    await flushWork()

    store.clearSession()
    if (outcome === 'resolved') text.resolve('{"message":"Old session backup details"}')
    else text.reject(new Error('Old session read details'))

    const error = await reading
    expect(error).toBeInstanceOf(Error)
    expect(error).toMatchObject({ message: '会话已变更，请重新操作' })
    expect(error).not.toHaveProperty('status')
    expect(error).not.toHaveProperty('config')
    expect(error).not.toHaveProperty('headers')
    expect(error).not.toHaveProperty('response')
    expect(authApi.refresh).not.toHaveBeenCalled()
    expect(router.replace).not.toHaveBeenCalled()
  })
})

describe('request session binding', () => {
  beforeEach(() => { setActivePinia(createPinia()); vi.clearAllMocks() })

  it('rejects an old successful response after a new login', async () => {
    const response = deferred()
    let request!: InternalAxiosRequestConfig
    instance.defaults.adapter = config => { request = config; return response.promise }
    const store = useAuthStore()
    store.accessToken = 'old-token'
    const reading = get('/accounts')
    const result = reading.then(value => ({ value }), error => ({ error }))
    await flushWork()
    vi.mocked(authApi.login).mockResolvedValue({ access_token: 'new-token', expires_in: 900 })
    await store.login('password')
    response.resolve({ data: { code: 0, data: { old: true } }, config: request, status: 200, statusText: 'OK', headers: new AxiosHeaders() })
    expect(await result).toHaveProperty('error')
    expect(store.accessToken).toBe('new-token')
  })

  it('never replays an old 401 with a new session token', async () => {
    const response = deferred()
    let request!: InternalAxiosRequestConfig
    const adapter = vi.fn(config => { request = config; return response.promise })
    instance.defaults.adapter = adapter
    const store = useAuthStore()
    store.accessToken = 'old-token'
    const reading = get('/accounts').catch(error => error)
    await flushWork()
    vi.mocked(authApi.login).mockResolvedValue({ access_token: 'new-token', expires_in: 900 })
    await store.login('password')
    response.reject(new AxiosError('expired', '401', request, undefined, { data: { code: 40102 }, config: request, status: 401, statusText: 'Unauthorized', headers: new AxiosHeaders() }))
    await reading
    expect(adapter).toHaveBeenCalledTimes(1)
    expect(authApi.refresh).not.toHaveBeenCalled()
    expect(store.accessToken).toBe('new-token')
  })
})


describe('request refresh coordination', () => {
  beforeEach(() => { setActivePinia(createPinia()); vi.clearAllMocks() })
  function expired(config: InternalAxiosRequestConfig) {
    return new AxiosError('expired', '401', config, undefined, { data: { code: 40102 }, config, status: 401, statusText: 'Unauthorized', headers: new AxiosHeaders() })
  }

  it('does not replay or redirect when a new login overtakes a pending refresh', async () => {
    const refresh = deferred()
    vi.mocked(authApi.refresh).mockReturnValue(refresh.promise)
    const adapter = vi.fn(config => Promise.reject(expired(config)))
    instance.defaults.adapter = adapter
    const store = useAuthStore()
    store.accessToken = 'old-token'
    const reading = get('/accounts').catch(error => error)
    await flushWork()
    vi.mocked(authApi.login).mockResolvedValue({ access_token: 'new-token', expires_in: 900 })
    await store.login('password')
    refresh.resolve({ access_token: 'late-old-refresh' })
    await reading
    expect(adapter).toHaveBeenCalledTimes(1)
    expect(store.accessToken).toBe('new-token')
    expect(router.replace).not.toHaveBeenCalled()
  })

  it('shares one current-session refresh and replays both requests with the renewed token', async () => {
    const refresh = deferred()
    vi.mocked(authApi.refresh).mockReturnValue(refresh.promise)
    instance.defaults.adapter = config => config.headers.get('Authorization') === 'Bearer renewed-token'
      ? Promise.resolve({ data: { code: 0, data: config.url }, config, status: 200, statusText: 'OK', headers: new AxiosHeaders() })
      : Promise.reject(expired(config))
    const store = useAuthStore()
    store.accessToken = 'old-token'
    const reading = Promise.all([get('/accounts'), get('/statistics/overview')])
    await flushWork()
    expect(authApi.refresh).toHaveBeenCalledTimes(1)
    refresh.resolve({ access_token: 'renewed-token' })
    expect(await reading).toEqual(['/accounts', '/statistics/overview'])
    expect(store.accessToken).toBe('renewed-token')
  })

  it('expires the current session and redirects when its own refresh fails', async () => {
    vi.mocked(authApi.refresh).mockRejectedValue(Object.assign(new Error('refresh revoked'), { status: 401 }))
    instance.defaults.adapter = config => Promise.reject(expired(config))
    const store = useAuthStore()
    store.accessToken = 'expired-token'
    await expect(get('/accounts')).rejects.toThrow()
    expect(store.accessToken).toBeNull()
    expect(router.replace).toHaveBeenCalledWith('/login?reason=expired')
  })

  it('shares a temporary failure without expiring or replaying pending reads and writes', async () => {
    const refresh = deferred()
    vi.mocked(authApi.refresh).mockReturnValue(refresh.promise)
    const dispatched: string[] = []
    instance.defaults.adapter = config => {
      dispatched.push(`${config.method}:${config.url}`)
      return config.headers.get('Authorization') === 'Bearer recovered-token'
        ? Promise.resolve({ data: { code: 0, data: config.url }, config, status: 200, statusText: 'OK', headers: new AxiosHeaders() })
        : Promise.reject(expired(config))
    }
    const store = useAuthStore()
    store.accessToken = 'expired-token'
    const generation = store.sessionGeneration
    const results = Promise.allSettled([get('/accounts'), post('/transactions', { amount: 5 })])
    await flushWork()
    expect(authApi.refresh).toHaveBeenCalledOnce()
    refresh.reject(Object.assign(new Error('private upstream failure'), { status: 503 }))
    const failures = await results
    for (const failure of failures) {
      expect(failure.status).toBe('rejected')
      if (failure.status === 'rejected') {
        expect(failure.reason).toMatchObject({ status: 503 })
        expect(failure.reason.message).toContain('登录续期暂时不可用')
        expect(failure.reason).not.toHaveProperty('config')
        expect(failure.reason).not.toHaveProperty('response')
      }
    }
    expect(dispatched).toEqual(['get:/accounts', 'post:/transactions'])
    expect(router.replace).not.toHaveBeenCalled()
    expect(store.accessToken).toBe('expired-token')
    expect(store.sessionGeneration).toBe(generation)

    vi.mocked(authApi.refresh).mockResolvedValue({ access_token: 'recovered-token', expires_in: 900 })
    await expect(get('/accounts')).resolves.toBe('/accounts')
    expect(dispatched.filter(item => item === 'post:/transactions')).toHaveLength(1)
    expect(store.sessionUnavailable).toBe(false)
  })
})
