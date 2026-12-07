// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import DynamicIcon from './DynamicIcon.vue'
import IconPicker from './IconPicker.vue'
import IconLibraryBrowser from './IconLibraryBrowser.vue'
import { findIcons, getCollections } from './iconLibrary'

vi.mock('./iconLibrary', async importOriginal => ({
  ...await importOriginal<typeof import('./iconLibrary')>(),
  findIcons: vi.fn(),
  getCollections: vi.fn(),
}))
vi.mock('./iconImages', () => ({ loadIconImage: vi.fn().mockResolvedValue('data:image/svg+xml,<svg/>') }))

const wrappers: VueWrapper[] = []
function picker(props: Record<string, unknown>) {
  const wrapper = mount(IconPicker, {
    props: { modelValue: '🍽️', ...props },
    global: { stubs: { AppDialog: { template: '<section><slot /></section>' } } },
  })
  wrappers.push(wrapper)
  return wrapper
}

beforeEach(() => {
  vi.mocked(getCollections).mockResolvedValue({
    mdi: { name: 'Material Design', total: 100 },
    tabler: { name: 'Tabler', total: 50 },
  })
  vi.mocked(findIcons).mockImplementation(async (query, prefix) => ({
    icons: query ? [] : [`${prefix || 'mdi'}:home`], more: false,
  }))
})
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.clearAllMocks()
})

describe('rendered icon controls', () => {
  it('applies the requested visual box and font size to historical emoji and fallback symbols', () => {
    for (const icon of ['🍽️', '👨‍👩‍👧', '★', 'unknown-legacy']) {
      const wrapper = mount(DynamicIcon, { props: { icon, size: 28 } })
      wrappers.push(wrapper)
      const glyph = wrapper.get('span').element as HTMLElement
      expect(glyph.style.fontSize).toBe('28px')
      expect(glyph.style.width).toBe('28px')
      expect(glyph.style.height).toBe('28px')
      expect(glyph.textContent).toBe(icon === 'unknown-legacy' ? '💳' : icon)
    }
  })

  it.each([false, true])('keeps distinct glyph, label and arrow slots across icon types (compact=%s)', async compact => {
    const wrapper = picker({ compact })
    for (const icon of ['🍽️', 'credit_card', 'mdi:food']) {
      await wrapper.setProps({ modelValue: icon })
      const trigger = wrapper.get('.shared-icon-trigger')
      expect(trigger.get('.shared-icon-trigger-glyph').element.children).toHaveLength(1)
      expect(trigger.find('.shared-icon-trigger-label').exists()).toBe(!compact)
      expect(trigger.find('.shared-icon-trigger-arrow').exists()).toBe(!compact)
      expect(trigger.element.children).toHaveLength(compact ? 1 : 3)
    }
  })

  it('retains a separate name track for both named and unnamed emoji options', async () => {
    const wrapper = picker({ emojiOptions: [
      { value: '🍽️', label: '餐饮', keywords: '餐饮' },
      { value: '🍚', label: '🍚', keywords: '米饭' },
    ] })
    await wrapper.get('.shared-icon-trigger').trigger('click')
    const options = wrapper.findAll('.shared-icon-grid > button')
    expect(options).toHaveLength(2)
    for (const option of options) {
      expect(option.find('.shared-icon-option-glyph').exists()).toBe(true)
      expect(option.find('.shared-icon-option-label').exists()).toBe(true)
    }
    expect(options[0]!.get('.shared-icon-option-label').text()).toBe('餐饮')
    expect(options[1]!.get('.shared-icon-option-label').text()).toBe('')
    await options[1]!.trigger('click')
    expect(wrapper.emitted('update:modelValue')).toEqual([['🍚']])
  })

  it.each([
    ['category', ['餐饮', '医疗', '教育']],
    ['tag', ['标签', '报销', '工作']],
    ['inventory', ['物品', '药品', '清洁']],
  ] as const)('offers local task icons for %s without a remote request', async (context, labels) => {
    const wrapper = picker({ context, modelValue: 'label' })
    await wrapper.get('.shared-icon-trigger').trigger('click')
    for (const label of labels) expect(wrapper.find(`[aria-label="使用${label}图标"]`).exists()).toBe(true)
    expect(findIcons).not.toHaveBeenCalled()
    expect(getCollections).not.toHaveBeenCalled()
  })

  it('keeps the existing account defaults and the saved legacy value until a new choice is made', async () => {
    const wrapper = picker({ modelValue: 'banknot' })
    await wrapper.get('.shared-icon-trigger').trigger('click')
    expect(wrapper.get('[aria-label="使用现金图标"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAll('.shared-icon-grid > button')).toHaveLength(26)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })
})

describe('library search scope', () => {
  it('clears only the keyword, preserves the selected library and restores input focus', async () => {
    const wrapper = mount(IconLibraryBrowser, { attachTo: document.body })
    wrappers.push(wrapper)
    await flushPromises()
    await wrapper.get('select').setValue('tabler')
    await flushPromises()
    await wrapper.get('input[type="search"]').setValue('不存在')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    await wrapper.get('[aria-label="清除图标搜索"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('select').element.value).toBe('tabler')
    expect(findIcons).toHaveBeenLastCalledWith('', 'tabler', 0)
    expect(document.activeElement).toBe(wrapper.get('input[type="search"]').element)
    expect(wrapper.find('[aria-label="tabler:home"]').exists()).toBe(true)
  })

  it('uses return to common icons to reset the keyword and library together', async () => {
    const wrapper = mount(IconLibraryBrowser, { props: { defaultIcons: ['mdi:food'] } })
    wrappers.push(wrapper)
    await flushPromises()
    await wrapper.get('select').setValue('tabler')
    await wrapper.get('input[type="search"]').setValue('不存在')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text() === '返回常用图标')!.trigger('click')
    await flushPromises()
    expect(wrapper.get('select').element.value).toBe('')
    expect(wrapper.get<HTMLInputElement>('input[type="search"]').element.value).toBe('')
    expect(wrapper.find('[aria-label="mdi:food"]').exists()).toBe(true)
  })
})
