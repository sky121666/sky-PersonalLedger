import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios'
import { createPinia, setActivePinia } from 'pinia'
import client from '@/platform/http/client'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { bindSessionPort } from '@/platform/session/port'
import { useAuthStore } from '@/stores/auth'
import { memoryDraftDatabase } from '@/test/draftDatabase'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import { restoreDraftAttachments } from './draftAttachments'
import { createDraftRepository, type DraftContent } from './drafts'

const originalAdapter = client.defaults.adapter
let requests: InternalAxiosRequestConfig[]
let auth: ReturnType<typeof useAuthStore>

beforeEach(() => {
  setActivePinia(createPinia())
  auth = useAuthStore()
  auth.accessToken = 'fixture-expired'
  requests = []
  bindSessionPort({
    userId: 7,
    get accessToken() { return auth.accessToken },
    get sessionGeneration() { return auth.sessionGeneration },
    refresh: (silent, onExpired) => auth.refresh(silent, onExpired),
    clearSession: () => auth.clearSession(),
    onExpired() {},
  })
  client.defaults.adapter = async () => { throw Error('Unexpected fixture request') }
})

afterEach(() => { client.defaults.adapter = originalAdapter })

function reply(config: InternalAxiosRequestConfig, status: number, data: unknown) {
  const response = { config, status, statusText: String(status), data, headers: new AxiosHeaders() }
  if (status >= 400) throw new AxiosError('fixture HTTP failure', String(status), config, undefined, response)
  return response
}

async function storedDraft() {
  const content: DraftContent = {
    form: {
      type: 'expense', amount: '12.34', account_id: 'cash', to_account_id: '', category_id: 'food',
      member_id: '', paid_by_member_id: '', tag_names: ['保留'], transaction_date: '2026-11-04T10:00',
      remark: '尚未保存的原输入', images: '["transactions/receipt.pdf","transactions/retained.pdf"]',
    },
    initialForm: 'original-form', editVersion: 'original-version',
    originalImages: '["transactions/retained.pdf"]', originalCategory: null, editConflict: '',
    files: [{
      id: 'draft-file', name: 'receipt.pdf', type: 'application/pdf', lastModified: 123,
      blob: new Blob(['original receipt'], { type: 'application/pdf' }),
      path: 'transactions/receipt.pdf', status: 'uploaded',
    }],
  }
  const { database, records } = memoryDraftDatabase()
  const repository = createDraftRepository(7, database)
  const draft = await repository.save('fixture-transaction', null, content)
  return { draft, repository, records, originalRecords: structuredClone(records) }
}

describe('draft attachment recovery through generated requests and HTTP refresh', () => {
  it.each([404, 409])('retains the draft without reuploading after renewal HTTP %s and permits retry', async status => {
    const fixture = await storedDraft()
    const originalDraft = structuredClone(fixture.draft)
    const generation = auth.sessionGeneration
    let unavailable = true
    client.defaults.adapter = async config => {
      requests.push(config)
      if (config.url === '/auth/refresh') {
        return unavailable
          ? reply(config, status, { code: status * 100, message: 'fixture renewal unavailable' })
          : reply(config, 200, { code: 0, data: { access_token: 'fixture-renewed', expires_in: 900 } })
      }
      if (config.url === '/upload/download') {
        return config.headers.get('Authorization') === 'Bearer fixture-expired'
          ? reply(config, 401, new Blob(['{"code":40102,"message":"expired"}'], { type: 'application/json' }))
          : reply(config, 200, new Blob(['original receipt'], { type: 'application/pdf' }))
      }
      if (config.url === '/upload' && config.method === 'post') {
        return reply(config, 200, { code: 0, data: { path: 'transactions/unnecessary-copy.pdf' } })
      }
      throw Error('Unexpected fixture request')
    }
    const restore = () => restoreDraftAttachments(
      'fixture-transaction', fixture.draft.form.images, fixture.draft.files, () => true,
      sessionRequestOptions({ sessionGeneration: generation }),
    )
    const failure = await restore().then(() => null, error => error)

    expect(requests.map(config => `${config.method}:${config.url}`)).toEqual([
      'get:/upload/download', 'post:/auth/refresh',
    ])
    expect(failure).toBeInstanceOf(SessionUnavailableError)
    expect(failure).toMatchObject({ status, message: expect.stringContaining('请稍后重试') })
    expect(fixture.draft).toEqual(originalDraft)
    expect(fixture.records).toEqual(fixture.originalRecords)
    expect(await fixture.repository.read('fixture-transaction')).toEqual(originalDraft)
    expect(await fixture.draft.files[0]!.blob.text()).toBe('original receipt')
    expect(auth.sessionGeneration).toBe(generation)
    expect(auth.sessionUnavailable).toBe(true)

    unavailable = false
    const recovered = await restore()
    expect(recovered.images).toBe('["transactions/receipt.pdf","transactions/retained.pdf"]')
    expect(recovered.files).toEqual(originalDraft.files)
    expect(fixture.draft).toEqual(originalDraft)
    expect(fixture.records).toEqual(fixture.originalRecords)
    expect(requests.filter(config => config.url === '/upload')).toHaveLength(0)
    expect(requests.filter(config => config.url === '/auth/refresh')).toHaveLength(2)
    expect(auth.sessionUnavailable).toBe(false)
  })

  it('reuploads the original bytes only after the download itself returns 404', async () => {
    const fixture = await storedDraft()
    auth.accessToken = 'fixture-valid'
    client.defaults.adapter = async config => {
      requests.push(config)
      if (config.url === '/upload/download') {
        return reply(config, 404, new Blob(['{"code":40400,"message":"file not found"}'], { type: 'application/json' }))
      }
      if (config.url === '/upload' && config.method === 'post') {
        return reply(config, 200, {
          code: 0, data: { path: 'transactions/restored.pdf', filename: 'receipt.pdf', size: 16, url: '' },
        })
      }
      throw Error('Unexpected fixture request')
    }
    const result = await restoreDraftAttachments(
      'fixture-transaction', fixture.draft.form.images, fixture.draft.files, () => true,
      sessionRequestOptions(auth),
    )

    expect(requests.map(config => `${config.method}:${config.url}`)).toEqual([
      'get:/upload/download', 'post:/upload',
    ])
    expect(requests[0]!.params).toEqual({ path: 'transactions/receipt.pdf' })
    const uploaded = requests[1]!.data as FormData
    expect((uploaded.get('file') as File).name).toBe('receipt.pdf')
    expect(await (uploaded.get('file') as File).text()).toBe('original receipt')
    expect(uploaded.get('category')).toBe('transactions')
    expect(uploaded.get('ref_id')).toBe('fixture-transaction')
    expect(result.images).toBe('["transactions/restored.pdf","transactions/retained.pdf"]')
    expect(result.files[0]!.path).toBe('transactions/restored.pdf')
    expect(fixture.draft.files[0]!.path).toBe('transactions/receipt.pdf')
    expect(fixture.records).toEqual(fixture.originalRecords)
  })
})
