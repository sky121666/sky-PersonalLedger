import { afterEach, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import * as query from '@/platform/query'
import { componentScript, deferred, flushWork } from '@/test/componentScript'

const opened: ReturnType<typeof componentScript>[] = []
afterEach(() => { opened.splice(0).forEach(view => view.unmount()) })

it.each(['AIPage', 'AISettingsPage', 'SettingsPage'])('%s waits for the parent profile owner and refreshes after a new generation', async page => {
  const identity = ref<query.QueryIdentity>({
    origin: 'http://127.0.0.1:30550', apiBase: '/api/v1', userId: null, sessionGeneration: 1,
  })
  const ownerProfile = deferred<{ id: number }>()
  const parentReady = ownerProfile.promise.then(profile => { identity.value = { ...identity.value, userId: profile.id } })
  const provider = { id: 'fixture', name: 'fixture', enabled: true, provider_type: 'openai_compatible', base_url: 'https://ai.example.invalid/v1', model: 'fixture', created_at: '', updated_at: '' }
  const aiApi = {
    listProviders: vi.fn().mockResolvedValue([provider]),
    listReports: vi.fn().mockResolvedValue([]),
    listProviderPresets: vi.fn().mockResolvedValue([]),
    getScheduleSettings: vi.fn().mockResolvedValue({ enabled: false, weekly_enabled: false, monthly_enabled: false, hour: 3 }),
  }
  const profile = {
    id: 7, username: 'fixture', nickname: 'first owner', email: '', avatar: '', bio: '',
    created_at: '2026-11-01',
  }
  const profileApi = { get: vi.fn().mockResolvedValue(profile) }
  const count = vi.fn().mockResolvedValue({ data: { total: 12 } })
  const moduleName = page === 'SettingsPage' ? 'settings' : 'ai'
  const view = componentScript(`modules/${moduleName}/pages/${page}.vue`, page === 'AIPage'
    ? ['providersReady', 'reportsReady', 'loadError']
    : page === 'AISettingsPage' ? ['providers', 'schedule', 'loadError', 'scheduleError']
      : ['currentProfile', 'profileReady', 'profileError', 'profileForm', 'userStats'], {
    '@/platform/query': { ...query, useQueryIdentity: () => computed(() => identity.value), currentQueryIdentity: () => identity.value },
    '../api': { aiApi }, './api': { aiApi },
    './profileApi': { profileApi },
    '@/contracts/generated/ledger': { listTransactions: count },
    '@/modules/accounts/index': { accountQueries: { list: (owner: query.QueryIdentity) => ({
      queryKey: query.ledgerQueryKey(owner, 'accounts', 'list'),
      enabled: owner.userId !== null,
      queryFn: async () => ({ list: [{ id: 'fixture' }] }),
    }) } },
    './notificationApi': { notificationApi: {} }, '../notificationApi': { notificationApi: {} },
    './systemApi': { systemApi: {} }, '../systemApi': { systemApi: {} },
    './importApi': { transactionImportApi: {} }, './backupApi': { backupApi: {} },
    '@/stores/auth': { useAuthStore: () => ({ isLoggedIn: true, sessionGeneration: identity.value.sessionGeneration }) },
    '@/composables/useToast': { toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() } },
    '../../../../package.json': { version: 'fixture' },
    '@/assets/ai-report.css': {},
    'vue-router': { useRouter: () => ({ replace() {}, push() {} }), onBeforeRouteLeave() {} },
  }, {}, { window: { location: { origin: identity.value.origin }, addEventListener() {}, removeEventListener() {} }, URL })
  opened.push(view)
  view.mount()
  await flushWork()
  expect(aiApi.listProviders).not.toHaveBeenCalled()
  expect(profileApi.get).not.toHaveBeenCalled()
  expect(count).not.toHaveBeenCalled()
  ownerProfile.resolve({ id: 7 })
  await parentReady
  await flushWork(40)
  if (page === 'AIPage') {
    expect(view.entry.providersReady.value).toBe(true)
    expect(view.entry.reportsReady.value).toBe(true)
    expect(view.entry.loadError.value).toBe('')
  } else if (page === 'AISettingsPage') {
    expect(view.entry.providers.value).toHaveLength(1)
    expect(view.entry.schedule.value.hour).toBe(3)
    expect(view.entry.loadError.value).toBe('')
    expect(view.entry.scheduleError.value).toBe('')
  } else {
    expect(view.entry.currentProfile.value.nickname).toBe('first owner')
    expect(view.entry.profileReady.value).toBe(false)
    expect(view.entry.profileError.value).toBe('')
    expect(view.entry.profileForm.value.nickname).toBe('')
    expect(view.entry.userStats.value.totalTransactions).toBe(12)
  }
  aiApi.listProviders.mockResolvedValue([])
  profileApi.get.mockResolvedValue({ ...profile, id: 8, nickname: 'second owner' })
  identity.value = { ...identity.value, userId: 8, sessionGeneration: 2 }
  await flushWork(40)
  if (page === 'SettingsPage') {
    expect(view.entry.currentProfile.value.nickname).toBe('second owner')
    expect(view.entry.profileForm.value.nickname).toBe('')
    expect(view.entry.profileReady.value).toBe(false)
  }
  else if (page === 'AISettingsPage') expect(view.entry.providers.value).toEqual([])
  else expect(view.entry.loadError.value).toBe('')
})
