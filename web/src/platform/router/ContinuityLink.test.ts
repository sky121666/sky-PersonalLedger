// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import ContinuityLink from './ContinuityLink.vue'
import { continuityName } from '@/design-system/continuity'

async function makeRouter() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/transactions', component: { template: '<div />' } },
    ],
  })
  await router.push('/')
  await router.isReady()
  return router
}

describe('ContinuityLink', () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'startViewTransition')
  const originalMatchMedia = window.matchMedia

  afterEach(() => {
    if (originalDescriptor) {
      Object.defineProperty(document, 'startViewTransition', originalDescriptor)
    } else {
      Reflect.deleteProperty(document, 'startViewTransition')
    }
    window.matchMedia = originalMatchMedia
    document.documentElement.classList.remove('ledger-shared-transition')
  })

  it('does not intercept target="_blank" or download links', async () => {
    const router = await makeRouter()
    const pushSpy = vi.spyOn(router, 'push')
    const wrapper = mount({
      components: { ContinuityLink },
      template: `
        <div>
          <ContinuityLink id="blank" to="/transactions" target="_blank">ext</ContinuityLink>
          <ContinuityLink id="dl" to="/transactions" download="ledger.csv">dl</ContinuityLink>
        </div>
      `,
    }, { global: { plugins: [router] } })

    for (const id of ['#blank', '#dl']) {
      const link = wrapper.get(id).element
      // Observe the component's decision before happy-dom follows the URL.
      let intercepted: boolean | undefined
      link.addEventListener('click', event => {
        intercepted = event.defaultPrevented
        event.preventDefault()
      }, { once: true })
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
      expect(intercepted, id).toBe(false)
    }
    wrapper.unmount()
    expect(pushSpy).not.toHaveBeenCalled()
  })

  it('applies view-transition-name only to the clicked link when siblings share a target name', async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as unknown as typeof window.matchMedia
    let finish!: () => void
    const snapshotNames: string[] = []
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: (cb: () => Promise<void>) => {
        document.querySelectorAll('a').forEach(a => {
          const name = (a as HTMLElement).style.getPropertyValue('view-transition-name')
          if (name) snapshotNames.push(`${a.id}:${name}`)
        })
        const done = Promise.resolve().then(cb)
        return {
          updateCallbackDone: done,
          finished: new Promise<void>(resolve => { finish = resolve }),
        }
      },
    })

    const router = await makeRouter()
    const shared = continuityName('drilldown', 'all')
    const wrapper = mount({
      components: { ContinuityLink },
      setup: () => ({ shared }),
      template: `
        <div>
          <ContinuityLink id="first" to="/transactions" :continuity-name="shared">one</ContinuityLink>
          <ContinuityLink id="second" to="/transactions" :continuity-name="shared">two</ContinuityLink>
        </div>
      `,
    }, { attachTo: document.body, global: { plugins: [router] } })

    expect((wrapper.get('#first').element as HTMLElement).style.getPropertyValue('view-transition-name')).toBe('')
    expect((wrapper.get('#second').element as HTMLElement).style.getPropertyValue('view-transition-name')).toBe('')

    await wrapper.get('#first').trigger('click')
    expect(snapshotNames).toEqual([`first:${shared}`])

    finish()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect((wrapper.get('#first').element as HTMLElement).style.getPropertyValue('view-transition-name')).toBe('')
    wrapper.unmount()
  })
})
