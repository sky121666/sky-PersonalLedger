// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import ColorPicker from './ColorPicker.vue'

const wrappers: VueWrapper[] = []
afterEach(() => wrappers.splice(0).forEach(wrapper => wrapper.unmount()))

describe('shared color selection', () => {
  it('names the palette, keeps its original color order and recognizes historical letter casing', () => {
    const colors = ['#007AFF', '#FF9500', '#8E8E93']
    const wrapper = mount(ColorPicker, { props: { modelValue: '#007aff', colors, label: '分类颜色' } })
    wrappers.push(wrapper)
    expect(wrapper.get('legend').text()).toBe('分类颜色')
    const buttons = wrapper.findAll('button')
    expect(buttons.map(button => button.attributes('title'))).toEqual(colors)
    expect(buttons.map(button => button.attributes('aria-pressed'))).toEqual(['true', 'false', 'false'])
    expect(buttons[0]!.find('svg').exists()).toBe(true)
    expect(buttons[1]!.find('svg').exists()).toBe(false)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('updates the actual model with the exact selected value and never submits the containing form', async () => {
    const value = ref('#007aff')
    const submit = vi.fn((event: Event) => event.preventDefault())
    const wrapper = mount(defineComponent({
      setup: () => () => h('form', { onSubmit: submit }, [
        h(ColorPicker, {
          modelValue: value.value,
          colors: ['#007AFF', '#FF9500'],
          'onUpdate:modelValue': color => { value.value = color },
        }),
      ]),
    }), { attachTo: document.body })
    wrappers.push(wrapper)
    await wrapper.findAll('button')[1]!.trigger('click')
    expect(value.value).toBe('#FF9500')
    expect(wrapper.findAll('[aria-pressed="true"]')).toHaveLength(1)
    expect(wrapper.get('[aria-pressed="true"]').attributes('aria-label')).toBe('选择颜色 #FF9500')
    expect(submit).not.toHaveBeenCalled()
    expect(wrapper.findAll('button').every(button => button.attributes('type') === 'button')).toBe(true)
  })

  it('preserves an existing custom color instead of replacing it with the first preset', async () => {
    const wrapper = mount(ColorPicker, { props: { modelValue: '#123456', colors: ['#EF4444', '#007AFF'] } })
    wrappers.push(wrapper)
    expect(wrapper.get('legend').text()).toBe('颜色')
    expect(wrapper.find('[aria-pressed="true"]').exists()).toBe(false)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    await wrapper.setProps({ colors: ['#34C759', '#30B0C7'] })
    expect(wrapper.props('modelValue')).toBe('#123456')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it.each([
    ['#FFFFFF', '#000000'],
    ['#000000', '#FFFFFF'],
  ])('keeps the selected check readable on %s', (color, foreground) => {
    const wrapper = mount(ColorPicker, { props: { modelValue: color!, colors: [color!] } })
    wrappers.push(wrapper)
    expect((wrapper.get('svg').element as SVGElement).style.color).toBe(foreground)
    expect(wrapper.get('.shared-color-swatch').attributes('aria-hidden')).toBe('true')
  })

})
