// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, onMounted, reactive } from 'vue'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import ui from '@nuxt/ui/vue-plugin'
import DesignSystemProvider from '@/design-system/DesignSystemProvider.vue'
import { bindSessionPort } from '@/platform/session/port'
import { createLedgerQueryClient, currentQueryIdentity, invalidateLedgerChange } from '@/platform/query'
import { deferred } from '@/test/componentScript'
import * as generated from '@/contracts/generated/ledger'
import { authApi, identityQueries, useIdentityReads, type UserProfile } from './index'
import { profileApi } from './profileApi'
import { apiTokenApi } from './tokenApi'
import { aiApi, type AIReport } from '@/modules/ai/index'
import { accountApi } from '@/modules/accounts/index'
import AIPage from '@/modules/ai/pages/AIPage.vue'
import AISettingsPage from '@/modules/ai/pages/AISettingsPage.vue'
import SettingsPage from '@/modules/settings/pages/SettingsPage.vue'

const session = reactive({ userId: 7 as number | null, sessionGeneration: 3 })
const disposals: (() => void)[] = []
const profile: UserProfile = {
  id: 7, username: 'fixture', nickname: '首个用户', email: '', avatar: '', bio: '',
  created_at: '2026-11-01',
}
const provider = {
  id: 'fixture', name: '首个服务', provider_type: 'openai_compatible', base_url: 'https://ai.example.invalid/v1',
  model: 'fixture', enabled: true, created_at: '', updated_at: '',
}
const report: AIReport = {
  id: 'first', report_type: 'monthly', period_start: '2026-10-01', period_end: '2026-10-31',
  status: 'completed', content_json: '{"summary":"第一份 fixture 报告"}', snapshot_json: '{}',
  provider_id: provider.id, provider_name: provider.name, model: 'fixture', prompt_version: 'personal-ledger-v3-masked',
  created_at: '2026-11-01T10:00:00Z', updated_at: '2026-11-01T10:00:00Z',
}

beforeEach(() => {
  session.userId = 7
  session.sessionGeneration = 3
  bindSessionPort({
    accessToken: 'fixture', get userId() { return session.userId },
    get sessionGeneration() { return session.sessionGeneration },
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
  vi.spyOn(authApi, 'getProfile').mockResolvedValue(profile)
  vi.spyOn(profileApi, 'get').mockResolvedValue(profile)
  vi.spyOn(aiApi, 'listProviders').mockResolvedValue([provider])
  vi.spyOn(aiApi, 'listReports').mockResolvedValue([report])
  vi.spyOn(aiApi, 'listProviderPresets').mockResolvedValue([])
  vi.spyOn(aiApi, 'getScheduleSettings').mockResolvedValue({ enabled: false, weekly_enabled: false, monthly_enabled: false, hour: 3 })
  vi.spyOn(aiApi, 'generateReport').mockResolvedValue(report)
  vi.spyOn(aiApi, 'testProvider').mockResolvedValue({ ok: true })
  vi.spyOn(generated, 'listTransactions').mockResolvedValue({ code: 0, message: 'ok', data: { list: [], total: 12, page: 1, page_size: 1 } })
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 })
  vi.spyOn(apiTokenApi, 'list').mockResolvedValue({ list: [] })
})
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

async function page(path: '/ai' | '/ai/settings' | '/settings', resolveParentOwner = false) {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/ai', component: AIPage }, { path: '/ai/settings', component: AISettingsPage },
    { path: '/settings', component: SettingsPage },
  ] })
  const client = createLedgerQueryClient()
  await router.push(path)
  const wrapper = mount(defineComponent({
    setup() {
      if (resolveParentOwner) onMounted(async () => { session.userId = (await authApi.getProfile()).id })
      return () => h(DesignSystemProvider, null, { default: () => h(RouterView) })
    },
  }), {
    attachTo: document.body,
    global: { plugins: [router, createPinia(), ui, [VueQueryPlugin, { queryClient: client }]] },
  })
  disposals.push(() => { wrapper.unmount(); client.clear(); client.unmount() })
  await flushPromises()
  return { wrapper, client }
}

it.each(['/ai', '/ai/settings', '/settings'] as const)('mounts direct route %s while its parent profile is still resolving', async path => {
  session.userId = null
  const parent = deferred<UserProfile>()
  vi.mocked(authApi.getProfile).mockReturnValue(parent.promise)
  const view = await page(path, true)
  expect(aiApi.listProviders).not.toHaveBeenCalled()
  expect(profileApi.get).not.toHaveBeenCalled()
  expect(generated.listTransactions).not.toHaveBeenCalled()
  parent.resolve(profile)
  await flushPromises()
  await flushPromises()
  expect(view.wrapper.text()).toContain(path === '/ai' ? '第一份 fixture 报告' : path === '/ai/settings' ? '首个服务' : '首个用户')
  expect(view.wrapper.text()).not.toContain('读取失败')
  if (path === '/settings') {
    expect(profileApi.get).toHaveBeenCalledTimes(1)
    expect(generated.listTransactions).toHaveBeenCalledTimes(1)
  } else expect(aiApi.listProviders).toHaveBeenCalledTimes(1)
  expect(aiApi.generateReport).not.toHaveBeenCalled()
  expect(aiApi.testProvider).not.toHaveBeenCalled()
})

it('updates the mounted AI document and provider availability after external invalidation', async () => {
  const view = await page('/ai')
  expect(view.wrapper.get('[data-testid="ai-report-document"]').text()).toContain('第一份 fixture 报告')
  vi.mocked(aiApi.listReports).mockResolvedValue([{ ...report, id: 'external', content_json: '{"summary":"外部更新后的报告"}' }])
  vi.mocked(aiApi.listProviders).mockResolvedValue([{ ...provider, enabled: false }])
  await invalidateLedgerChange(view.client, currentQueryIdentity(), { kind: 'ai' })
  await flushPromises()
  expect(view.wrapper.get('[data-testid="ai-report-document"]').text()).toContain('外部更新后的报告')
  expect(view.wrapper.findAll('button').find(button => button.text().includes('新建分析'))?.attributes('disabled')).toBeDefined()
  expect(aiApi.generateReport).not.toHaveBeenCalled()
  expect(aiApi.testProvider).not.toHaveBeenCalled()
})

it('updates the mounted AI settings list after external invalidation', async () => {
  const view = await page('/ai/settings')
  vi.mocked(aiApi.listProviders).mockResolvedValue([{ ...provider, name: '外部更新的服务' }])
  await invalidateLedgerChange(view.client, currentQueryIdentity(), { kind: 'ai' })
  await flushPromises()
  expect(view.wrapper.get('.ai-settings-providers').text()).toContain('外部更新的服务')
  expect(view.wrapper.get('.ai-settings-providers').text()).not.toContain('首个服务')
  expect(aiApi.testProvider).not.toHaveBeenCalled()
})

it.each(['save', 'test', 'toggle', 'delete'] as const)('ignores the previous owner AI settings %s completion while the current owner is busy', async action => {
  const previous = deferred()
  if (action === 'save' || action === 'toggle') vi.spyOn(aiApi, 'updateProvider').mockReturnValueOnce(previous.promise)
  if (action === 'test') vi.mocked(aiApi.testProvider).mockReturnValueOnce(previous.promise)
  if (action === 'delete') vi.spyOn(aiApi, 'deleteProvider').mockReturnValueOnce(previous.promise)
  const view = await page('/ai/settings')
  if (action === 'save') {
    await view.wrapper.get('[aria-label="编辑 首个服务"]').trigger('click')
    await view.wrapper.get('#ai-service-name').setValue('旧身份的草稿')
    await view.wrapper.get('form').trigger('submit')
  } else if (action === 'delete') {
    await view.wrapper.get('[aria-label="删除 首个服务"]').trigger('click')
    Array.from(document.querySelectorAll('button')).find(button => button.textContent === '确认删除')!.click()
  } else {
    await view.wrapper.get(`[aria-label="${action === 'test' ? '测试 首个服务 的连接' : '停用 首个服务'}"]`).trigger('click')
  }
  await flushPromises()
  const nextProvider = { ...provider, id: 'second', name: '后登录的服务' }
  vi.mocked(aiApi.listProviders).mockResolvedValue([nextProvider])
  session.userId = 8
  session.sessionGeneration++
  await flushPromises()
  expect(view.wrapper.get('.ai-settings-providers').text()).toContain('后登录的服务')
  const nextTest = view.wrapper.get('[aria-label="测试 后登录的服务 的连接"]')
  expect(nextTest.attributes('disabled')).toBeUndefined()
  const current = deferred<Awaited<ReturnType<typeof aiApi.testProvider>>>()
  vi.mocked(aiApi.testProvider).mockReturnValueOnce(current.promise)
  await nextTest.trigger('click')
  previous.resolve({ ...provider, ok: true })
  await flushPromises()
  expect(nextTest.attributes('disabled')).toBeDefined()
  expect(view.wrapper.get('.ai-settings-feedback').text()).toContain('正在测试连接')
  expect(document.body.textContent).not.toContain('删除失败')
  expect(document.body.textContent).not.toContain('服务状态更新失败')
  current.resolve({ ok: true })
  await flushPromises()
  expect(view.wrapper.get('.ai-settings-feedback').text()).toContain('连接测试通过')
  expect(nextTest.attributes('disabled')).toBeUndefined()
})

it('updates mounted settings statistics and token summaries after external invalidation', async () => {
  const token = { id: 1, name: '原令牌', token_prefix: 'fixture', scopes: ['ledger:read' as const], last_used_at: null, expires_at: null, created_at: '' }
  vi.mocked(apiTokenApi.list).mockResolvedValue({ list: [token] })
  const view = await page('/settings')
  const opener = view.wrapper.findAll('button').find(button => button.text().includes('API Token'))!
  await opener.trigger('click')
  await flushPromises()
  expect(document.body.textContent).toContain('原令牌')
  vi.mocked(apiTokenApi.list).mockResolvedValue({ list: [{ ...token, name: '外部更新的令牌' }] })
  vi.mocked(generated.listTransactions).mockResolvedValue({ code: 0, message: 'ok', data: { list: [], total: 27, page: 1, page_size: 1 } })
  await invalidateLedgerChange(view.client, currentQueryIdentity(), { kind: 'all' })
  await flushPromises()
  expect(document.body.textContent).toContain('外部更新的令牌')
  expect(view.wrapper.findAll('.font-nums').map(node => node.text()).join(' ')).toContain('27')
})

it('does not replace the new settings owner with a delayed profile from the previous generation', async () => {
  const previous = deferred<UserProfile>()
  vi.mocked(profileApi.get).mockReturnValueOnce(previous.promise)
  const view = await page('/settings')
  vi.mocked(profileApi.get).mockResolvedValue({ ...profile, id: 8, nickname: '后登录的用户' })
  session.userId = 8
  session.sessionGeneration++
  await flushPromises()
  expect(view.wrapper.get('.finance-profile-trigger').text()).toContain('后登录的用户')
  previous.resolve(profile)
  await flushPromises()
  expect(view.wrapper.get('.finance-profile-trigger').text()).toContain('后登录的用户')
  expect(view.wrapper.get('.finance-profile-trigger').text()).not.toContain('首个用户')
})

async function openProfile(view: Awaited<ReturnType<typeof page>>) {
  await view.wrapper.get('.finance-profile-trigger').trigger('click')
  await flushPromises()
  return new DOMWrapper(document.body).get('[role="dialog"]')
}

it('updates the mounted profile card after identity invalidation', async () => {
  const view = await page('/settings')
  expect(view.wrapper.get('.finance-profile-trigger').text()).toContain('首个用户')
  vi.mocked(profileApi.get).mockResolvedValue({ ...profile, nickname: '失效后新资料', bio: '最新签名' })
  await invalidateLedgerChange(view.client, currentQueryIdentity(), { kind: 'system' })
  await flushPromises()
  expect(view.wrapper.get('.finance-profile-trigger').text()).toContain('失效后新资料')
  expect(view.wrapper.get('.finance-profile-trigger').text()).toContain('最新签名')
})

it('keeps cancelled profile edits out of the card and shared Query cache', async () => {
  const update = vi.spyOn(profileApi, 'update').mockResolvedValue(profile)
  const view = await page('/settings')
  const dialog = await openProfile(view)
  await dialog.get('[aria-label="昵称"]').setValue('未保存昵称')
  await dialog.get('[aria-label="个性签名"]').setValue('未保存签名')
  expect(view.wrapper.get('.finance-profile-trigger').text()).toContain('首个用户')
  expect(view.wrapper.get('.finance-profile-trigger').text()).not.toContain('未保存')
  await dialog.get('[aria-label="关闭编辑个人信息"]').trigger('click')
  await flushPromises()
  expect(view.wrapper.get('.finance-profile-trigger').text()).toContain('首个用户')
  expect(view.client.getQueryData(identityQueries.profile(currentQueryIdentity()).queryKey)).toEqual(profile)
  expect(update).not.toHaveBeenCalled()
  const reopened = await openProfile(view)
  expect((reopened.get('[aria-label="昵称"]').element as HTMLInputElement).value).toBe('首个用户')
})

it('updates profile facts without replacing an open editing draft', async () => {
  const view = await page('/settings')
  const dialog = await openProfile(view)
  await dialog.get('[aria-label="昵称"]').setValue('我的编辑草稿')
  await dialog.get('[aria-label="个性签名"]').setValue('正在编辑签名')
  vi.mocked(profileApi.get).mockResolvedValue({ ...profile, nickname: '外部新资料', bio: '外部新签名' })
  await invalidateLedgerChange(view.client, currentQueryIdentity(), { kind: 'system' })
  await flushPromises()
  expect(view.wrapper.get('.finance-profile-trigger').text()).toContain('外部新资料')
  expect((dialog.get('[aria-label="昵称"]').element as HTMLInputElement).value).toBe('我的编辑草稿')
  expect((dialog.get('[aria-label="个性签名"]').element as HTMLInputElement).value).toBe('正在编辑签名')
})

it('blocks profile writes after a failed read and preserves the editing draft through retry', async () => {
  const update = vi.spyOn(profileApi, 'update').mockResolvedValue(profile)
  const view = await page('/settings')
  const dialog = await openProfile(view)
  await dialog.get('[aria-label="昵称"]').setValue('重试后仍保留的草稿')
  vi.mocked(profileApi.get).mockRejectedValue(Error('资料读取失败'))
  await invalidateLedgerChange(view.client, currentQueryIdentity(), { kind: 'system' })
  await flushPromises()
  expect(dialog.get('[role="alert"]').text()).toContain('读取成功后才能修改')
  expect(dialog.findAll('button').some(button => button.text() === '保存')).toBe(false)
  expect(update).not.toHaveBeenCalled()
  vi.mocked(profileApi.get).mockResolvedValue({ ...profile, nickname: '重新确认的资料' })
  await dialog.findAll('button').find(button => button.text() === '重新读取个人信息')!.trigger('click')
  await flushPromises()
  expect((dialog.get('[aria-label="昵称"]').element as HTMLInputElement).value).toBe('重试后仍保留的草稿')
  expect(view.wrapper.get('.finance-profile-trigger').text()).toContain('重新确认的资料')
  await dialog.findAll('button').find(button => button.text() === '保存')!.trigger('click')
  await flushPromises()
  expect(update).toHaveBeenCalledExactlyOnceWith({
    nickname: '重试后仍保留的草稿', email: '', avatar: '', bio: '',
  }, expect.objectContaining({ _sessionGeneration: 3 }))
})

it('renders the confirmed profile response after saving instead of the submitted draft', async () => {
  vi.spyOn(profileApi, 'update').mockResolvedValue({ ...profile, nickname: '服务确认的昵称', bio: '服务确认的签名' })
  const view = await page('/settings')
  const dialog = await openProfile(view)
  await dialog.get('[aria-label="昵称"]').setValue('提交的昵称')
  await dialog.findAll('button').find(button => button.text() === '保存')!.trigger('click')
  await flushPromises()
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(view.wrapper.get('.finance-profile-trigger').text()).toContain('服务确认的昵称')
  expect(view.wrapper.get('.finance-profile-trigger').text()).toContain('服务确认的签名')
  expect(view.wrapper.get('.finance-profile-trigger').text()).not.toContain('提交的昵称')
})

it('keeps manual owner confirmation reads free of background profile requests', async () => {
  const client = createLedgerQueryClient()
  let reads!: ReturnType<typeof useIdentityReads>
  const wrapper = mount(defineComponent({
    setup() {
      reads = useIdentityReads()
      return () => h('div')
    },
  }), { global: { plugins: [[VueQueryPlugin, { queryClient: client }]] } })
  disposals.push(() => { wrapper.unmount(); client.clear(); client.unmount() })
  await flushPromises()
  expect(profileApi.get).not.toHaveBeenCalled()
  expect(await reads.profile()).toEqual(profile)
  await invalidateLedgerChange(client, currentQueryIdentity(), { kind: 'system' })
  await flushPromises()
  expect(profileApi.get).toHaveBeenCalledTimes(1)
})

it('discards the old owner profile draft and its delayed refresh on an identity change', async () => {
  const view = await page('/settings')
  const dialog = await openProfile(view)
  await dialog.get('[aria-label="昵称"]').setValue('旧用户的未保存草稿')
  const previous = deferred<UserProfile>()
  vi.mocked(profileApi.get).mockReturnValueOnce(previous.promise)
    .mockResolvedValue({ ...profile, id: 8, nickname: '后登录的资料' })
  const refreshing = invalidateLedgerChange(view.client, currentQueryIdentity(), { kind: 'system' })
  await flushPromises()
  session.userId = 8
  session.sessionGeneration++
  await flushPromises()
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(view.wrapper.get('.finance-profile-trigger').text()).toContain('后登录的资料')
  previous.resolve({ ...profile, nickname: '迟到的旧用户资料' })
  await refreshing
  await flushPromises()
  expect(view.wrapper.get('.finance-profile-trigger').text()).not.toContain('旧用户')
  const reopened = await openProfile(view)
  expect((reopened.get('[aria-label="昵称"]').element as HTMLInputElement).value).toBe('后登录的资料')
})
