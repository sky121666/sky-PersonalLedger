import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios'
import client from '@/platform/http/client'
import { bindSessionPort } from '@/platform/session/port'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import type { Category as CategoryDto, Tag as TagDto } from '@/contracts/generated/model'
import { categoryApi } from './categoryApi'
import { tagApi } from './tagApi'

const category: CategoryDto = { id: 'food', user_id: 7, name: '餐饮', type: 'expense', icon: 'utensils',
  color: '#007aff', is_system: false, sort_order: 0, created_at: '', updated_at: '' }
const tag: TagDto = { id: 'trip', user_id: 7, name: '旅行', icon: 'tag', color: '#007aff',
  is_system: false, used_count: 4, created_at: '', updated_at: '' }
let adapter: typeof client.defaults.adapter
let requests: InternalAxiosRequestConfig[]
let wire: unknown

beforeEach(() => {
  bindSessionPort({ accessToken: null, userId: 7, sessionGeneration: 3, refresh: async () => false,
    clearSession() {}, onExpired() {} })
  requests = []
  wire = { code: 0, message: 'ok' }
  adapter = client.defaults.adapter
  client.defaults.adapter = (async config => {
    requests.push(config)
    return { data: wire, status: 200, statusText: 'OK', headers: {}, config }
  }) satisfies AxiosAdapter
})
afterEach(() => { client.defaults.adapter = adapter })

describe('classification module through the generated transport', () => {
  it('unwraps category lists and keeps the requested type, generation and signal', async () => {
    wire = { code: 0, message: 'ok', data: { list: [category] } }
    const controller = new AbortController()
    expect(await categoryApi.getList('expense', {
      ...sessionRequestOptions({ sessionGeneration: 3 }, controller.signal),
      params: { trace: 'fixture', type: 'income' },
    })).toEqual([category])
    expect(requests[0]).toMatchObject({
      method: 'get', url: '/categories', params: { type: 'expense', trace: 'fixture' }, _sessionGeneration: 3,
    })
    expect(requests[0]?.signal).toBe(controller.signal)
  })

  it.each([undefined, {}, { list: null }, { list: [{ ...category, type: 'transfer' }] }])(
    'rejects malformed category data instead of reporting an empty success', async data => {
      wire = { code: 0, data }
      await expect(categoryApi.getList()).rejects.toThrow('分类响应格式异常')
    })

  it('keeps category detail and edit routes and payloads', async () => {
    wire = { code: 0, message: 'ok', data: category }
    expect(await categoryApi.getById('food/legacy')).toEqual(category)
    expect(await categoryApi.create({ name: '餐饮', type: 'expense' })).toEqual(category)
    expect(await categoryApi.update('food', { name: '外食', icon: 'utensils' })).toEqual(category)
    expect(requests.map(request => [request.method, request.url])).toEqual([
      ['get', '/categories/food%2Flegacy'], ['post', '/categories'], ['put', '/categories/food'],
    ])
    expect(JSON.parse(requests[1]?.data)).toEqual({ name: '餐饮', type: 'expense' })
    expect(JSON.parse(requests[2]?.data)).toEqual({ name: '外食', icon: 'utensils' })
    expect(requests[2]?.headers.get('Content-Type')).toBe('application/json')
  })

  it.each(['disabled', 'deleted'] as const)('retains category retirement action %s', async action => {
    wire = { code: 0, message: 'ok', data: { action } }
    await expect(categoryApi.delete('food')).resolves.toEqual({ action })
    expect(requests[0]).toMatchObject({ method: 'delete', url: '/categories/food' })
  })

  it.each([undefined, null, {}])('retains legacy empty category retirement feedback', async data => {
    wire = { code: 0, message: 'ok', data }
    expect((await categoryApi.delete('food'))?.action).toBeUndefined()
  })

  it('rejects an unknown retirement result', async () => {
    wire = { code: 0, message: 'ok', data: { action: 'recalculate' } }
    await expect(categoryApi.delete('food')).rejects.toThrow('分类响应格式异常')
  })

  it('unwraps tag data and preserves the exact save payload', async () => {
    const controller = new AbortController()
    wire = { code: 0, message: 'ok', data: [tag] }
    expect(await tagApi.list(sessionRequestOptions({ sessionGeneration: 3 }, controller.signal))).toEqual([tag])
    expect(requests[0]).toMatchObject({ method: 'get', url: '/tags', _sessionGeneration: 3 })
    expect(requests[0]?.signal).toBe(controller.signal)
    wire = { code: 0, message: 'ok', data: tag }
    expect(await tagApi.getById('trip/legacy')).toEqual(tag)
    expect(await tagApi.create({ name: '旅行', color: '#007aff' })).toEqual(tag)
    expect(await tagApi.update('trip', { name: '外出', icon: 'tag' })).toEqual(tag)
    expect(requests.map(request => [request.method, request.url])).toEqual([
      ['get', '/tags'], ['get', '/tags/trip%2Flegacy'], ['post', '/tags'], ['put', '/tags/trip'],
    ])
    expect(JSON.parse(requests[2]?.data)).toEqual({ name: '旅行', color: '#007aff' })
    expect(JSON.parse(requests[3]?.data)).toEqual({ name: '外出', icon: 'tag' })
    wire = { code: 0, message: 'ok', data: null }
    await expect(tagApi.delete('trip')).resolves.toBeUndefined()
    expect(requests[4]).toMatchObject({ method: 'delete', url: '/tags/trip' })
  })

  it.each([null, { list: [] }, [{ ...tag, used_count: '4' }]])('rejects malformed tag data', async data => {
    wire = { code: 0, data }
    await expect(tagApi.list()).rejects.toThrow('标签响应格式异常')
  })
})
