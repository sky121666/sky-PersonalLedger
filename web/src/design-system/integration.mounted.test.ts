// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, reactive } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import ui from '@nuxt/ui/vue-plugin'
import UButton from '@nuxt/ui/components/Button.vue'
import UForm from '@nuxt/ui/components/Form.vue'
import UFormField from '@nuxt/ui/components/FormField.vue'
import UInput from '@nuxt/ui/components/Input.vue'
import { z } from 'zod'
import DesignSystemProvider from './DesignSystemProvider.vue'

describe('plain Vue design system integration', () => {
  afterEach(() => { document.body.innerHTML = '' })

  it('validates a mounted form and renders its bundled Lucide icon with the application provider', async () => {
    const submissions: string[] = []
    const schema = z.object({ name: z.string().min(1, '请输入名称') })
    const Host = defineComponent({
      components: { DesignSystemProvider, UForm, UFormField, UInput, UButton },
      setup() {
        const state = reactive({ name: '' })
        return { state, schema, submit: () => { submissions.push(state.name) } }
      },
      template: `<DesignSystemProvider><UForm :state="state" :schema="schema" @submit="submit">
        <UFormField label="名称" name="name"><UInput v-model="state.name" /></UFormField>
        <UButton type="submit" icon="i-lucide-check">保存</UButton>
      </UForm></DesignSystemProvider>`,
    })
    const router = createRouter({ history: createMemoryHistory(), routes: [] })
    const wrapper = mount(Host, { attachTo: document.body, global: { plugins: [router, ui] } })
    try {
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(submissions).toEqual([])
      expect(wrapper.text()).toContain('请输入名称')
      expect(wrapper.find('button svg').exists()).toBe(true)
      await wrapper.get('input').setValue('日常账户')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(submissions).toEqual(['日常账户'])
      expect(wrapper.get('input').element.value).toBe('日常账户')
    } finally {
      wrapper.unmount()
    }
  })
})
