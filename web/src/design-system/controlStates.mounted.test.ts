// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import ui from '@nuxt/ui/vue-plugin'
import DesignSystemProvider from './DesignSystemProvider.vue'
import SelectionControl from './components/SelectionControl.vue'
import Toast from './components/Toast.vue'
import { toast } from '@/composables/useToast'

const wrappers: VueWrapper[] = []
const options = [{ value: 'daily', label: '日常账户' }, { value: 'reserve', label: '备用账户' }]

async function settle() {
  await nextTick()
  await flushPromises()
}

async function host(template: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { template: '<div />' } }],
  })
  await router.push('/')
  const wrapper = mount(defineComponent({
    components: { DesignSystemProvider, SelectionControl, Toast },
    setup: () => ({ value: ref('daily'), disabled: ref(false), options }),
    template: `<DesignSystemProvider>${template}</DesignSystemProvider>`,
  }), { attachTo: document.body, global: { plugins: [router, ui] } })
  wrappers.push(wrapper)
  await settle()
  return wrapper
}

beforeEach(() => {
  toast.clear()
})

afterEach(async () => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  toast.clear()
  await settle()
  document.body.innerHTML = ''
  document.documentElement.style.removeProperty('--ledger-motion-selection')
  vi.restoreAllMocks()
})

describe('公共控件的主题与反馈状态', () => {
  it('分段切换使用当前主题时长，同时保留选中值与按下语义', async () => {
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([new DOMRect(0, 0, 120, 44)] as unknown as DOMRectList)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 120, 44))
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(120)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(44)
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    } as unknown as MediaQueryList)
    const animate = vi.fn((_keyframes: Keyframe[], _options: KeyframeAnimationOptions) => ({ cancel() {}, finish() {} } as unknown as Animation))
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'animate')
    Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate })
    try {
      const wrapper = await host('<SelectionControl v-model="value" :options="options" label="账户类型" style="--ledger-motion-selection:83ms" />')
      await wrapper.get('button:last-child').trigger('click')
      await settle()
      expect(wrapper.vm.value).toBe('reserve')
      expect(wrapper.get('button:last-child').attributes('aria-pressed')).toBe('true')
      expect(animate).toHaveBeenCalledOnce()
      expect(animate.mock.calls[0]?.[1]).toMatchObject({ duration: 83 })
    } finally {
      if (original) Object.defineProperty(Element.prototype, 'animate', original)
      else Reflect.deleteProperty(Element.prototype, 'animate')
    }
  })

  it('禁用分段不改变值，恢复后方向键继续选择并移动焦点', async () => {
    const wrapper = await host('<SelectionControl v-model="value" :options="options" label="账户类型" :disabled="disabled" />')
    wrapper.vm.disabled = true
    await settle()
    await wrapper.get('button:last-child').trigger('click')
    await wrapper.get('button:first-of-type').trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.vm.value).toBe('daily')
    expect(wrapper.findAll('button').every(button => button.element.disabled)).toBe(true)
    wrapper.vm.disabled = false
    await settle()
    await wrapper.get('button:first-of-type').trigger('keydown', { key: 'End' })
    expect(wrapper.vm.value).toBe('reserve')
    expect(document.activeElement).toBe(wrapper.get('button:last-child').element)
  })

  it('传送到 body 的四类提示保留可访问状态与独立关闭行为', async () => {
    const wrapper = await host('<Toast />')
    toast.success('保存完成', 0)
    toast.error('保存失败，输入已保留', 0)
    toast.warning('请先核对金额', 0)
    toast.info('暂未应用外观', 0)
    await settle()
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    expect(document.body.querySelectorAll('[role="status"]')).toHaveLength(3)
    const error = document.body.querySelector('[role="alert"]')
    expect(error?.getAttribute('aria-live')).toBe('assertive')
    expect(error?.getAttribute('aria-atomic')).toBe('true')
    expect(error?.textContent).toContain('保存失败，输入已保留')
    document.body.querySelector<HTMLButtonElement>('button[aria-label="关闭提示：保存完成"]')!.click()
    await settle()
    expect(document.body.textContent).not.toContain('保存完成')
    expect(document.body.querySelectorAll('[role="status"]')).toHaveLength(2)
    expect(document.body.querySelector('[role="alert"]')).not.toBeNull()
  })
})
