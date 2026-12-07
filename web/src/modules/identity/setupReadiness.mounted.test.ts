// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { createLedgerQueryClient } from '@/platform/query'
import { bindSessionPort } from '@/platform/session/port'
import { setupApi } from './setupApi'
import SetupPage from './pages/SetupPage.vue'

const auth = vi.hoisted(() => ({
  initialized: false, isLoggedIn: false, checkAuth: vi.fn().mockResolvedValue(undefined),
  init: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))

const disposals: (() => void)[] = []
afterEach(() => { disposals.splice(0).forEach(dispose => dispose()); vi.restoreAllMocks(); auth.init.mockClear() })

async function setupPage() {
  bindSessionPort({ accessToken: null, userId: undefined, sessionGeneration: 0, refresh: async () => false, clearSession() {}, onExpired() {} })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/setup', component: SetupPage }] })
  await router.push('/setup')
  const client = createLedgerQueryClient()
  const wrapper = mount(SetupPage, { global: { plugins: [router, [VueQueryPlugin, { queryClient: client }]] } })
  disposals.push(() => { wrapper.unmount(); client.clear(); client.unmount() })
  await flushPromises()
  return wrapper
}

it('F05 keeps unknown setup status visible and blocks continuation until a successful retry', async () => {
  vi.spyOn(setupApi, 'getStatus').mockRejectedValueOnce(Error('fixture offline')).mockResolvedValue({
    initialized: false, database: { driver: 'sqlite', path: './fixture.db', dsn_configured: false, max_open_conns: 0, max_idle_conns: 0 },
  })
  const wrapper = await setupPage()
  expect(wrapper.get('[role="alert"]').text()).toContain('fixture offline')
  expect(wrapper.text()).not.toContain('默认配置可直接继续')
  expect(wrapper.findAll('button').some(button => button.text().includes('继续使用当前配置') && !(button.element as HTMLButtonElement).disabled)).toBe(false)
  await wrapper.findAll('button').find(button => button.text().includes('重新读取初始化状态'))!.trigger('click')
  await flushPromises()
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  await wrapper.findAll('button').find(button => button.text().includes('继续使用当前配置'))!.trigger('click')
  expect(wrapper.text()).toContain('设置访问密码')
  expect(auth.init).not.toHaveBeenCalled()
})

it.each([
  { initialized: false },
  { initialized: false, database: { driver: '', path: '' } },
  { initialized: false, database: { driver: 'sqlite', path: '' } },
])('F05 keeps incomplete database status %j unconfirmed instead of displaying defaults', async status => {
  vi.spyOn(setupApi, 'getStatus').mockResolvedValue(status as Awaited<ReturnType<typeof setupApi.getStatus>>)
  const wrapper = await setupPage()
  expect(wrapper.get('[role="alert"]').text()).toContain('尚未确认当前数据库配置')
  expect(wrapper.text()).not.toContain('默认配置可直接继续')
  expect(wrapper.findAll('button').some(button => button.text().includes('继续使用当前配置'))).toBe(false)
  expect(auth.init).not.toHaveBeenCalled()
})
