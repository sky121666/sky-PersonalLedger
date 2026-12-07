import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useWorkspacePreferencesStore } from './workspacePreferences'
import { createPreferenceKey, type PreferenceStorage } from './home/preferences'
import { deferred } from '@/test/componentScript'

vi.mock('@/platform/session/api', () => ({ authApi: { getProfile: async () => ({ id: 7 }) } }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ sessionGeneration: 3 }) }))

beforeEach(() => { setActivePinia(createPinia()) })
afterEach(() => { vi.unstubAllGlobals() })

async function waitingWriter() {
  const gate = deferred<void>()
  const data = new Map<string, string>()
  const storage: PreferenceStorage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value) },
    removeItem: key => { data.delete(key) },
  }
  vi.stubGlobal('navigator', { locks: { request: (_name: string, _options: unknown, operation: () => unknown) => gate.promise.then(operation) } })
  const store = useWorkspacePreferencesStore()
  store.attachStorage(storage)
  await store.resolveOwner(3)
  return { store, data, gate }
}

describe('workspace writes under the shared browser lock', () => {
  it('closes an untouched home editor without creating a default preference record', async () => {
    const { store, data, gate } = await waitingWriter()
    store.beginEdit()
    const saving = store.commitEdit()
    gate.resolve()
    expect(await saving).toMatchObject({ status: 'saved' })
    expect(data.size).toBe(0)
    expect(store.editing).toBe(false)
  })

  it('preserves a newer local draft edit made while a save was waiting', async () => {
    const { store, data, gate } = await waitingWriter()
    store.beginEdit()
    store.removeWidget('budget')
    const saving = store.commitEdit()
    store.moveWidget('accounts', -1)
    const draft = JSON.stringify(store.draft)
    gate.resolve()
    expect(await saving).toMatchObject({ status: 'conflict' })
    expect(data.size).toBe(0)
    expect(JSON.stringify(store.draft)).toBe(draft)
  })

  it('checks the original revision after obtaining the lock and preserves a newer tab value', async () => {
    const { store, data, gate } = await waitingWriter()
    const saving = Promise.resolve(store.setPinned(['home', 'accounts', 'more'])).catch(error => error)
    expect(data.size).toBe(0)
    const key = createPreferenceKey(store.scope!, 'navigation')
    const remote = JSON.stringify({ version: 1, revision: 'other-tab', value: { mode: 'rail', pinned: ['home', 'tags', 'more'] } })
    data.set(key, remote)
    gate.resolve()
    expect(await saving).toBeInstanceOf(Error)
    expect(data.get(key)).toBe(remote)
    expect(store.navigation.pinned).not.toContain('accounts')
  })

  it('does not write a home draft cancelled while its storage lock was pending', async () => {
    const { store, data, gate } = await waitingWriter()
    store.beginEdit()
    store.removeWidget('budget')
    const saving = store.commitEdit()
    store.cancelEdit()
    gate.resolve()
    expect(await saving).toMatchObject({ status: 'conflict' })
    expect(data.size).toBe(0)
    expect(store.home.widgets.some(widget => widget.id === 'budget')).toBe(true)
  })

  it('never writes a preference from an owner invalidated while waiting for its lock', async () => {
    const { store, data, gate } = await waitingWriter()
    const saving = Promise.resolve(store.setNavigationMode('rail')).catch(error => error)
    store.invalidateOwner()
    gate.resolve()
    expect(await saving).toBeInstanceOf(Error)
    expect(data.size).toBe(0)
  })
})
