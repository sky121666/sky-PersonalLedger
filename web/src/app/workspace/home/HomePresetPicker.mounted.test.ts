// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import HomePresetPicker from './HomePresetPicker.vue'
import { useWorkspacePreferencesStore } from '../workspacePreferences'
import { createDefaultHomeLayout, normalizeHomeLayout } from './model'
import { createPreferenceKey, writePreferences } from './preferences'
import { homePresetLayout } from './presets'

const mocks = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }))
vi.mock('@/platform/storage/writeLock', () => ({
  withStorageWriteLock: async (_key: string, run: () => unknown) => run(),
}))
vi.mock('@/modules/identity', () => ({ useIdentityCommands: () => ({ updateHomePreset: mocks.save }) }))
vi.mock('@/platform/session/api', () => ({ authApi: { getProfile: mocks.get } }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ sessionGeneration: 7 }) }))

const scope = { apiBase: '/api/v1', userId: 12 }
beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  mocks.get.mockReset().mockResolvedValue({ id: 12, home_preset: 'overview' })
  mocks.save.mockReset().mockImplementation(async preset => ({ id: 12, home_preset: preset }))
})
async function setup() {
  const store = useWorkspacePreferencesStore()
  store.attachStorage(localStorage)
  await store.resolveOwner(7)
  const wrapper = mount(HomePresetPicker)
  const click = async (title: string) => {
    await wrapper.findAll('button').find(el => el.text() === title)!.trigger('click')
    await flushPromises()
  }
  return { store, wrapper, click }
}

describe('账号首页布局', () => {
  it.each(['overview', 'budget', 'transactions'] as const)('keeps every widget and both viewport orders valid for %s', preset => {
    const layout = homePresetLayout(preset)
    expect(normalizeHomeLayout(layout).ok).toBe(true)
    expect(layout.orders.desktop[0]).toBe(preset === 'overview' ? 'monthly-flow' : preset)
    expect(layout.orders.mobile).toEqual(layout.orders.desktop)
    expect(layout.widgets).toHaveLength(createDefaultHomeLayout().widgets.length)
    if (preset !== 'overview') expect(layout.widgets.find(w => w.kind === preset)?.sizes).toEqual({ desktop: 'large', mobile: 'large' })
  })

  it('switches on explicit choice and reads the account setting on next load', async () => {
    const { store, wrapper, click } = await setup()
    expect(wrapper.get('[aria-pressed=true]').text()).toBe('收支概览')
    await click('预算优先')
    expect(mocks.save).toHaveBeenCalledWith('budget')
    expect(wrapper.get('[aria-pressed=true]').text()).toBe('预算优先')
    expect(store.home.orders.mobile[0]).toBe('budget')
    expect(localStorage.length).toBe(0)
    store.invalidateOwner()
    mocks.get.mockResolvedValue({ id: 12, home_preset: 'transactions' })
    await store.resolveOwner(7)
    expect(store.home.orders.desktop[0]).toBe('transactions')
    store.beginEdit()
    await store.commitEdit()
    expect(localStorage.length).toBe(0)
    wrapper.unmount()
  })

  it('keeps a custom layout intact and restorable, and respects a newer edit', async () => {
    const custom = createDefaultHomeLayout()
    custom.orders.mobile.reverse()
    writePreferences(localStorage, scope, 'home', custom, null)
    const key = createPreferenceKey(scope, 'home')
    const original = localStorage.getItem(key)
    const { store, wrapper, click } = await setup()
    expect(wrapper.get('[aria-pressed=true]').text()).toBe('本机自定义')
    await click('交易优先')
    expect(store.home.orders.mobile[0]).toBe('transactions')
    expect(localStorage.getItem(key)).toBe(original)
    mocks.get.mockResolvedValue({ id: 12, home_preset: 'transactions' })
    await store.resolveOwner(7)
    expect(store.home.orders.mobile[0]).toBe('transactions')
    await click('本机自定义')
    expect(store.home).toEqual(custom)
    expect(mocks.save).toHaveBeenCalledTimes(1)
    await click('预算优先')
    store.beginEdit()
    store.removeWidget('spending')
    expect(await store.commitEdit()).toEqual({ status: 'saved' })
    expect(store.usesCustomHome).toBe(true)
    expect(store.home.orders.mobile).not.toContain('spending')
    wrapper.unmount()
  })

  it('never records a failed or mismatched save, or a late response after owner change', async () => {
    const { store, wrapper, click } = await setup()
    mocks.save.mockRejectedValueOnce(Error('offline'))
    await click('预算优先')
    expect(wrapper.get('[role=alert]').text()).toContain('保存失败')
    mocks.save.mockResolvedValueOnce({ id: 13, home_preset: 'budget' })
    await click('预算优先')
    expect(store.homePreset).toBe('overview')
    let finish!: (result: unknown) => void
    mocks.save.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    await click('预算优先')
    expect(wrapper.get('fieldset').attributes('disabled')).toBeDefined()
    store.invalidateOwner()
    mocks.get.mockResolvedValue({ id: 19, home_preset: 'transactions' })
    await store.resolveOwner(7)
    finish({ id: 12, home_preset: 'budget' })
    await flushPromises()
    expect(store.homePreset).toBe('transactions')
    expect(store.savingPreset).toBe(false)
    wrapper.unmount()
  })

  it.each([undefined, 'future', 'constructor'])('does not replace an unrecognized setting %s', async value => {
    mocks.get.mockResolvedValue({ id: 12, home_preset: value })
    const { store, wrapper } = await setup()
    expect(store.homePreset).toBe(null)
    expect(store.home).toEqual(createDefaultHomeLayout())
    expect(mocks.save).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
