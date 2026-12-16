// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import ui from '@nuxt/ui/vue-plugin'
import UModal from '@nuxt/ui/components/Modal.vue'
import USelectMenu from '@nuxt/ui/components/SelectMenu.vue'
import UButton from '@nuxt/ui/components/Button.vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import OptionPicker from '@/design-system/components/OptionPicker.vue'
import SelectionControl from '@/design-system/components/SelectionControl.vue'
import ActionMenu from '@/design-system/components/ActionMenu.vue'
import DesignSystemProvider from './DesignSystemProvider.vue'
import { provideOverlayViewportBottom } from './overlayViewport'

const options = [
  { value: 'daily', label: '日常账户', detail: '可用余额 100 元' },
  { value: 'reserve', label: '备用账户', detail: '可用余额 200 元' },
  { value: 'cash', label: '现金', detail: '随身零钱' },
]
let wrappers: VueWrapper[] = []

async function settle() {
  await nextTick()
  await flushPromises()
  await new Promise(resolve => setTimeout(resolve, 20))
  await flushPromises()
}

async function host<Bindings extends Record<string, unknown>>(template: string, setup: () => Bindings) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { template: '<div />' } }],
  })
  await router.push('/')
  const wrapper = mount(defineComponent({
    components: { DesignSystemProvider, AppDialog, OptionPicker, SelectionControl, ActionMenu },
    setup,
    template: `<DesignSystemProvider>${template}</DesignSystemProvider>`,
  }), { attachTo: document.body, global: { plugins: [router, ui] } })
  wrappers.push(wrapper)
  await settle()
  return wrapper
}

function element<Selected extends HTMLElement = HTMLElement>(selector: string) {
  const result = document.querySelector<Selected>(selector)
  expect(result, selector).not.toBeNull()
  return result!
}

async function click(selector: string) {
  element(selector).click()
  await settle()
}

async function key(keyValue: string, target = document.activeElement!, shiftKey = false) {
  const event = new KeyboardEvent('keydown', { key: keyValue, shiftKey, bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  await settle()
  return event
}

async function dialogHost(extra = '') {
  return host(`
    <button id="launch" @click="open = true">打开</button>
    <AppDialog v-if="open" title="编辑账户" :busy="busy" :return-focus="returnFocus" @close="open = false" @escape="escape">
      <input id="draft" v-model="draft" aria-label="备注" />
      <OptionPicker v-model="account" :options="options" label="账户" :searchable="true" />
      <button id="cancel" @click="open = false">取消</button>
      ${extra}
      <template #footer><button id="save">保存</button></template>
    </AppDialog>`, () => ({
    open: ref(false), busy: ref(false), draft: ref('原备注'), account: ref('daily'),
    options, returnFocus: ref<HTMLElement | null>(null), escape: vi.fn(),
  }))
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return this.isConnected && !this.hidden ? [new DOMRect(0, 0, 120, 40)] as unknown as DOMRectList : [] as unknown as DOMRectList
  })
})

afterEach(async () => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
  await settle()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('公共弹窗的真实挂载契约', () => {
  it('仅适配声明了键盘避让的弹窗，处理视口平移、缩放和卸载', async () => {
    const viewport = Object.assign(new EventTarget(), { height: 350, offsetTop: 24, scale: 1 })
    vi.stubGlobal('visualViewport', viewport)
    try {
      await host(`
        <AppDialog v-if="open" title="录入" sheet @close="open = false">
          <input data-fit-visual-viewport />
        </AppDialog>`, () => ({ open: ref(true) }))
      const layer = element('.finance-layer')
      expect(layer.style.getPropertyValue('--dialog-bottom')).toBe((innerHeight - 374) + 'px')
      viewport.offsetTop = 40
      viewport.dispatchEvent(new Event('scroll'))
      expect(layer.style.getPropertyValue('--dialog-top')).toBe('40px')
      viewport.height = 210
      viewport.dispatchEvent(new Event('resize'))
      expect(layer.classList.contains('is-compact')).toBe(true)
      viewport.scale = 2
      viewport.dispatchEvent(new Event('resize'))
      expect(layer.classList.contains('fits-viewport')).toBe(false)
      await key('Escape')
      expect(layer.isConnected).toBe(false)
      viewport.scale = 1
      viewport.dispatchEvent(new Event('resize'))
      viewport.dispatchEvent(new Event('scroll'))
      expect(layer.classList.contains('fits-viewport')).toBe(false)
      await dialogHost()
      await click('#launch')
      expect(element('.finance-layer').classList.contains('fits-viewport')).toBe(false)
    } finally { vi.unstubAllGlobals() }
  })

  it('现有 AppDialog 通过真实 UModal 执行公共弹窗交互', async () => {
    const wrapper = await dialogHost()
    await click('#launch')
    expect(wrapper.findComponent(UModal).exists()).toBe(true)
    await key('Escape')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('保留可访问标题、布局 class、标题初始焦点与关闭后的触发器焦点', async () => {
    await dialogHost()
    element('#launch').focus()
    await click('#launch')
    const dialog = element('[role="dialog"]')
    expect([...dialog.querySelectorAll('h2')].filter(heading => heading.textContent === '编辑账户')).toHaveLength(1)
    expect(dialog.classList.contains('finance-dialog-panel')).toBe(true)
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(element(`#${dialog.getAttribute('aria-labelledby')}`).textContent).toBe('编辑账户')
    expect(document.activeElement).toBe(dialog.querySelector('.finance-dialog-head h2'))
    expect(dialog.closest('.finance-layer')).not.toBeNull()
    expect(dialog.querySelector('.finance-dialog-head')).not.toBeNull()
    expect(dialog.querySelector('.finance-dialog-body')).not.toBeNull()
    expect(dialog.querySelector('.finance-dialog-footer #save')).not.toBeNull()
    await key('Escape')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(element('#launch'))
  })

  it('busy 阻止 Escape、背景和关闭按钮关闭，解除 busy 后可关闭', async () => {
    const wrapper = await dialogHost()
    await click('#launch')
    wrapper.vm.busy = true
    await settle()
    expect(element('[role="dialog"]').getAttribute('aria-busy')).toBe('true')
    expect(element<HTMLButtonElement>('button[aria-label="关闭编辑账户"]').disabled).toBe(true)
    await key('Escape')
    await click('.finance-layer')
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    wrapper.vm.busy = false
    await settle()
    await click('button[aria-label="关闭编辑账户"]')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('外部 escape 消费事件时保留弹窗与未保存输入', async () => {
    const consume = (event: KeyboardEvent) => event.preventDefault()
    const wrapper = await host(`
      <AppDialog v-if="open" title="编辑" @escape="consume" @close="open = false">
        <input id="draft" v-model="draft" />
      </AppDialog>`, () => ({ open: ref(true), draft: ref('未保存'), consume }))
    const event = await key('Escape')
    expect(event.defaultPrevented).toBe(true)
    expect(wrapper.vm.open).toBe(true)
    expect(element<HTMLInputElement>('#draft').value).toBe('未保存')
  })

  it('取消不清除宿主输入，再次打开仍有原草稿', async () => {
    const wrapper = await dialogHost()
    await click('#launch')
    const input = element<HTMLInputElement>('#draft')
    input.value = '暂存备注'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await click('#cancel')
    expect(wrapper.vm.draft).toBe('暂存备注')
    await click('#launch')
    expect(element<HTMLInputElement>('#draft').value).toBe('暂存备注')
  })

  it('嵌套选择器先消费 Escape，再由第二次 Escape 关闭外层', async () => {
    await dialogHost()
    await click('#launch')
    await click('button[aria-label="账户"]')
    expect(document.querySelector('[role="listbox"]')).not.toBeNull()
    await key('Escape')
    expect(document.querySelector('[role="listbox"]')).toBeNull()
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    expect(document.activeElement).toBe(element('button[aria-label="账户"]'))
    await key('Escape')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('嵌套弹窗只关闭最上层，并返回外层触发器', async () => {
    await host(`
      <AppDialog title="外层" @close="outerClose">
        <button id="nested-launch" @click="nested = true">选择图标</button>
        <AppDialog v-if="nested" title="内层" @close="nested = false"><input aria-label="搜索图标" /></AppDialog>
      </AppDialog>`, () => ({ nested: ref(false), outerClose: vi.fn() }))
    element('#nested-launch').focus()
    await click('#nested-launch')
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(2)
    await key('Escape')
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
    expect(document.activeElement).toBe(element('#nested-launch'))
  })

  it('支持 initialFocus 与可用 fallbackFocus', async () => {
    await host(`
      <button id="fallback" ref="fallback">返回入口</button>
      <AppDialog v-if="open" title="编辑" initial-focus="#draft" :fallback-focus="fallback" @close="open = false">
        <input id="draft" />
      </AppDialog>`, () => ({ open: ref(true), fallback: ref<HTMLElement | null>(null) }))
    expect(document.activeElement).toBe(element('#draft'))
    await key('Escape')
    expect(document.activeElement).toBe(element('#fallback'))
  })

  it('替换编辑弹窗后，旧弹窗的关闭回调不抢走新弹窗指定的初始焦点', async () => {
    await host(`
      <AppDialog :key="stage" :title="stage === 'category' ? '添加分类' : '添加物品'" initial-focus="#editor-input">
        <input id="editor-input" />
        <button v-if="stage === 'category'" id="next-editor" @click="stage = 'item'">返回物品</button>
      </AppDialog>`, () => ({ stage: ref('category') }))
    element('#next-editor').focus()
    await click('#next-editor')
    expect(element('[role="dialog"]').textContent).toContain('添加物品')
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
    expect(document.activeElement).toBe(element('#editor-input'))
  })

  it('Tab 在首末控件之间循环，不进入弹窗外部', async () => {
    await dialogHost()
    await click('#launch')
    element('#save').focus()
    const forward = await key('Tab')
    expect(forward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(element('button[aria-label="关闭编辑账户"]'))
    const backward = await key('Tab', document.activeElement!, true)
    expect(backward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(element('#save'))
  })

  it('背景指针交互可关闭空闲弹窗，busy 时同一交互被阻止', async () => {
    const wrapper = await dialogHost()
    await click('#launch')
    wrapper.vm.busy = true
    await settle()
    element('.finance-layer').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
    await settle()
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    wrapper.vm.busy = false
    await settle()
    element('.finance-layer').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }))
    await settle()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('输入法组合期间 Escape 不关闭弹窗', async () => {
    await dialogHost()
    await click('#launch')
    element('#draft').focus()
    element('#draft').dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Escape', isComposing: true, bubbles: true, cancelable: true,
    }))
    await settle()
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  })
})

describe('公共选择控件的真实挂载契约', () => {
  it('现有 OptionPicker 通过真实 USelectMenu 执行选择交互', async () => {
    const wrapper = await host('<OptionPicker v-model="account" :options="options" label="账户" searchable />',
      () => ({ account: ref('daily'), options }))
    expect(wrapper.findComponent(USelectMenu).exists()).toBe(true)
    await click('button[aria-label="账户"]')
    await click('[role="option"]:last-child')
    expect(wrapper.vm.account).toBe('cash')
  })

  it('搜索 label 与 detail，选择后只发出原 value 并返回触发器', async () => {
    const wrapper = await host('<OptionPicker v-model="account" :options="options" label="账户" searchable />',
      () => ({ account: ref('daily'), options }))
    await click('button[aria-label="账户"]')
    const search = element<HTMLInputElement>('input[aria-label="搜索账户"]')
    expect(document.activeElement).toBe(search)
    search.value = '200'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(1)
    expect(element('[role="option"]').textContent).toContain('备用账户')
    await click('[role="option"]')
    expect(wrapper.vm.account).toBe('reserve')
    expect(document.querySelector('[role="listbox"]')).toBeNull()
    expect(document.activeElement).toBe(element('button[aria-label="账户"]'))
  })

  it('没有匹配项时给出状态反馈，Escape 不修改选择', async () => {
    const wrapper = await host('<OptionPicker v-model="account" :options="options" label="账户" searchable />',
      () => ({ account: ref('daily'), options }))
    await click('button[aria-label="账户"]')
    const search = element<HTMLInputElement>('input[aria-label="搜索账户"]')
    search.value = '不存在'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    expect(element('[role="status"]').textContent).toContain('没有匹配项')
    await key('Escape')
    expect(wrapper.vm.account).toBe('daily')
  })

  it('取消搜索后立即重新打开会清空关键词，宿主选择保持不变', async () => {
    const wrapper = await host('<OptionPicker v-model="account" :options="options" label="账户" searchable />',
      () => ({ account: ref('daily'), options }))
    await click('button[aria-label="账户"]')
    const search = element<HTMLInputElement>('input[aria-label="搜索账户"]')
    search.value = '不存在'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await key('Escape', search)
    await click('button[aria-label="账户"]')
    expect(element<HTMLInputElement>('input[aria-label="搜索账户"]').value).toBe('')
    expect(document.querySelectorAll('[role="option"]')).toHaveLength(3)
    expect(wrapper.vm.account).toBe('daily')
  })

  it('Tab 关闭选择器，避免把键盘焦点留在内部循环', async () => {
    await host('<OptionPicker v-model="account" :options="options" label="账户" searchable />',
      () => ({ account: ref('daily'), options }))
    await click('button[aria-label="账户"]')
    const event = await key('Tab')
    expect(document.querySelector('[role="listbox"]')).toBeNull()
    expect(event.defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(element('button[aria-label="账户"]'))
  })

  it('非搜索选择器支持方向键、Home、End 和键盘选择', async () => {
    const wrapper = await host('<OptionPicker v-model="account" :options="options" label="账户" />',
      () => ({ account: ref('daily'), options }))
    await click('button[aria-label="账户"]')
    expect(document.activeElement?.textContent).toContain('日常账户')
    await key('End')
    expect(document.activeElement?.textContent).toContain('现金')
    await key('Home')
    expect(document.activeElement?.textContent).toContain('日常账户')
    await key('ArrowDown')
    expect(document.activeElement?.textContent).toContain('备用账户')
    ;(document.activeElement as HTMLElement).click()
    await settle()
    expect(wrapper.vm.account).toBe('reserve')
  })

  it('disabled 不能打开，已展开时变为 disabled 会关闭', async () => {
    const wrapper = await host('<OptionPicker v-model="account" :options="options" label="账户" :disabled="disabled" />',
      () => ({ account: ref('daily'), options, disabled: ref(true) }))
    await click('button[aria-label="账户"]')
    expect(document.querySelector('[role="listbox"]')).toBeNull()
    wrapper.vm.disabled = false
    await settle()
    await click('button[aria-label="账户"]')
    expect(document.querySelector('[role="listbox"]')).not.toBeNull()
    wrapper.vm.disabled = true
    await settle()
    expect(document.querySelector('[role="listbox"]')).toBeNull()
  })

  it('分段保留 group/button pressed 语义与循环方向键', async () => {
    const wrapper = await host('<SelectionControl v-model="account" :options="options" label="账户类型" solid />',
      () => ({ account: ref('daily'), options }))
    const group = element('[role="group"][aria-label="账户类型"]')
    expect(group.classList.contains('is-solid')).toBe(true)
    expect(group.querySelector('.finance-selection-marker')).not.toBeNull()
    const buttons = group.querySelectorAll<HTMLButtonElement>('button')
    expect(buttons[0]?.getAttribute('aria-pressed')).toBe('true')
    buttons[0]!.focus()
    await key('ArrowLeft')
    expect(wrapper.vm.account).toBe('cash')
    expect(document.activeElement).toBe(buttons[2])
    await key('Home')
    expect(wrapper.vm.account).toBe('daily')
    await key('End')
    expect(wrapper.vm.account).toBe('cash')
  })

  it('disabled 分段不发出更新，解除 disabled 后仍可选择', async () => {
    const wrapper = await host('<SelectionControl v-model="account" :options="options" label="账户类型" :disabled="disabled" />',
      () => ({ account: ref('daily'), options, disabled: ref(true) }))
    const buttons = element('.finance-selection').querySelectorAll<HTMLButtonElement>('button')
    buttons[1]!.click()
    await key('ArrowRight', buttons[0]!)
    expect(wrapper.vm.account).toBe('daily')
    wrapper.vm.disabled = false
    await settle()
    buttons[1]!.click()
    await settle()
    expect(wrapper.vm.account).toBe('reserve')
  })

  it('减少动态时更新分段指示器位置，不启动 Web Animations', async () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 120, 40))
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(120)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40)
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'animate')
    const animate = vi.fn(() => ({ cancel: vi.fn(), finish: vi.fn() }))
    Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate })
    try {
      const wrapper = await host('<SelectionControl v-model="account" :options="options" label="账户类型" />',
        () => ({ account: ref('daily'), options }))
      await click('.finance-selection > button:last-child')
      expect(wrapper.vm.account).toBe('cash')
      expect(element('.finance-selection-marker').style.width).toBe('120px')
      expect(animate).not.toHaveBeenCalled()
    } finally {
      if (original) Object.defineProperty(Element.prototype, 'animate', original)
      else Reflect.deleteProperty(Element.prototype, 'animate')
    }
  })

  it('分段使用真实 UButton 并保留按钮选择事件', async () => {
    const wrapper = await host('<SelectionControl v-model="account" :options="options" label="账户类型" />',
      () => ({ account: ref('daily'), options }))
    expect(wrapper.findAllComponents(UButton)).toHaveLength(3)
    await click('.finance-selection > button:last-child')
    expect(wrapper.vm.account).toBe('cash')
  })

  it('空字符串仍是有效的全部选项，不受 Nuxt 的清空值限制', async () => {
    const wrapper = await host('<OptionPicker v-model="account" :options="options" label="账户" searchable />',
      () => ({ account: ref('daily'), options: [{ value: '', label: '全部账户' }, ...options] }))
    await click('button[aria-label="账户"]')
    await click('[role="option"]:first-child')
    expect(wrapper.vm.account).toBe('')
    expect(element('button[aria-label="账户"]').textContent).toContain('全部账户')
  })
})

describe('公共操作菜单的真实挂载契约', () => {
  it('按应用提供的通用遮挡边界关闭不可见触发器的菜单', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 600, 40, 40))
    await host('<ActionMenu label="账户操作" :actions="actions" />', () => {
      provideOverlayViewportBottom(() => innerHeight - 568)
      return { actions: [{ id: 'edit', label: '编辑' }] }
    })
    await click('button[aria-label="账户操作"]')
    expect(document.querySelector('[role="menu"]')).toBeNull()
  })
  it('Tab 关闭菜单并保留浏览器的默认焦点移动', async () => {
    await host('<ActionMenu label="账户操作" :actions="actions" />',
      () => ({ actions: [{ id: 'edit', label: '编辑' }] }))
    await click('button[aria-label="账户操作"]')
    const event = await key('Tab')
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(event.defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(element('button[aria-label="账户操作"]'))
  })

  it('保留菜单语义，选择只通知原 action id', async () => {
    const action = vi.fn()
    await host('<ActionMenu label="账户操作" :actions="actions" @action="action" />',
      () => ({ actions: [{ id: 'edit', label: '编辑' }, { id: 'delete', label: '删除', danger: true }], action }))
    expect(element('button[aria-label="账户操作"]').getAttribute('aria-haspopup')).toBe('menu')
    await click('button[aria-label="账户操作"]')
    await click('[role="menuitem"]:last-child')
    expect(action).toHaveBeenCalledExactlyOnceWith('delete')
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(element('button[aria-label="账户操作"]'))
  })

  it('保留 menu/menuitem 语义，Escape 返回触发器且不执行操作', async () => {
    const action = vi.fn()
    await host('<ActionMenu label="账户操作" :actions="actions" @action="action" />',
      () => ({ actions: [{ id: 'edit', label: '编辑' }, { id: 'delete', label: '删除', danger: true }], action }))
    element('button[aria-label="账户操作"]').focus()
    await click('button[aria-label="账户操作"]')
    expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(2)
    await key('Escape')
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(element('button[aria-label="账户操作"]'))
    expect(action).not.toHaveBeenCalled()
  })

  it('弹窗内操作菜单先消费 Escape，第二次才关闭弹窗', async () => {
    await host(`<AppDialog v-if="open" title="编辑账户" @close="open = false">
      <ActionMenu label="账户操作" :actions="actions" />
    </AppDialog>`, () => ({ open: ref(true), actions: [{ id: 'edit', label: '编辑' }] }))
    await click('button[aria-label="账户操作"]')
    await key('Escape')
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    await key('Escape')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('弹窗内菜单保持选项焦点，选择只通知原 action id 并返回入口', async () => {
    const action = vi.fn()
    await host(`<AppDialog title="编辑账户">
      <ActionMenu label="账户操作" :actions="actions" @action="action" />
    </AppDialog>`, () => ({
      actions: [{ id: 'edit', label: '编辑' }, { id: 'archive', label: '归档' }], action,
    }))
    await click('button[aria-label="账户操作"]')
    expect(document.activeElement).toBe(element('[role="menuitem"]:first-child'))
    await key('End')
    expect(document.activeElement).toBe(element('[role="menuitem"]:last-child'))
    await click('[role="menuitem"]:last-child')
    expect(action).toHaveBeenCalledExactlyOnceWith('archive')
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
    expect(document.activeElement).toBe(element('button[aria-label="账户操作"]'))
  })

  it('菜单操作打开弹窗后保留新弹窗焦点，关闭后回到菜单入口', async () => {
    await host(`<ActionMenu label="账户操作" :actions="actions" @action="open = true" />
      <AppDialog v-if="open" title="编辑账户" @close="open = false"><input aria-label="名称" /></AppDialog>`,
    () => ({ open: ref(false), actions: [{ id: 'edit', label: '编辑' }] }))
    await click('button[aria-label="账户操作"]')
    await click('[role="menuitem"]')
    expect(document.activeElement).toBe(element('.finance-dialog-head h2'))
    await key('Escape')
    expect(document.activeElement).toBe(element('button[aria-label="账户操作"]'))
  })
})
