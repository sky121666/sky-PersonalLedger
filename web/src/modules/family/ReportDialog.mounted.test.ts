// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { bindSessionPort } from '@/platform/session/port'
import { deferred } from '@/test/componentScript'
import ReportDialog from './ReportDialog.vue'
import { managePass, viewReport, type SharedReport } from './reportPass'

vi.mock('./reportPass', async importOriginal => ({
  ...await importOriginal<typeof import('./reportPass')>(), managePass: vi.fn(), viewReport: vi.fn(),
}))
const session = reactive({ userId: 2, sessionGeneration: 1, accessToken: 'fixture', refresh: vi.fn(), clearSession: vi.fn(), onExpired: vi.fn() })
const pass = 'b'.repeat(43)
const target = { name: '甲', month: '2026-11', id: 'm1' }
const result = { name: '甲', month: '2026-11', expense_total: 12, count: 1, categories: [{ name: '餐饮', amount: 12, count: 1 }] }
const global = { stubs: { AppDialog: { template: '<section><slot /></section>' } } }
beforeEach(() => {
  vi.clearAllMocks()
  bindSessionPort(session)
  vi.stubGlobal('location', new URL('https://ledger.invalid/login'))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('masks and clears the input, ignores duplicates and discards a late result after pagehide', async () => {
  const pending = deferred<SharedReport>()
  vi.mocked(viewReport).mockReturnValueOnce(pending.promise)
  const wrapper = mount(ReportDialog, { global })
  const input = wrapper.get('input')
  expect(input.attributes('type')).toBe('password')
  await input.setValue(pass)
  await Promise.all([wrapper.get('button').trigger('click'), wrapper.get('button').trigger('click')])
  expect(viewReport).toHaveBeenCalledTimes(1)
  expect(input.element.value).toBe('')
  window.dispatchEvent(new Event('pagehide'))
  expect(vi.mocked(viewReport).mock.calls[0][1].aborted).toBe(true)
  pending.resolve(result)
  await flushPromises()
  expect(wrapper.text()).not.toContain('餐饮')
  expect(wrapper.emitted('close')).toHaveLength(1)
  wrapper.unmount()
})

it('clears the single report on visibility loss', async () => {
  vi.mocked(viewReport).mockResolvedValueOnce(result)
  const wrapper = mount(ReportDialog, { global })
  await wrapper.get('input').setValue(pass)
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('¥12.00')
  expect(wrapper.get('meter').attributes('aria-label')).toContain('餐饮')
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  await flushPromises()
  expect(wrapper.text()).not.toContain('餐饮')
  expect(wrapper.emitted('close')).toHaveLength(1)
  wrapper.unmount()
})

it('requires an explicit issue, then forgets the pass on session change', async () => {
  vi.mocked(managePass).mockResolvedValueOnce({ pass, expires: Date.now() + 600000 })
  const wrapper = mount(ReportDialog, { global, props: { target } })
  expect(managePass).not.toHaveBeenCalled()
  expect(wrapper.text()).toContain('作废查看码')
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain(pass)
  session.sessionGeneration++
  await flushPromises()
  expect(wrapper.text()).not.toContain(pass)
  expect(wrapper.emitted('close')).toHaveLength(1)
  wrapper.unmount()
})
