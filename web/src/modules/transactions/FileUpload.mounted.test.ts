// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { h, ref } from 'vue'
import { FileUpload } from './index'
import { fileApi } from './fileApi'

const disposals: (() => void)[] = []
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  vi.restoreAllMocks()
})

it.each(['transactions', 'lendings', 'reminders'] as const)(
  'keeps attachment bytes, ownership and local removal through the async %s entry',
  async category => {
    const path = `${category}/fixture/receipt.pdf`
    vi.spyOn(fileApi, 'upload').mockResolvedValue({ path, filename: 'receipt.pdf', size: 13, url: '' })
    vi.spyOn(fileApi, 'download').mockResolvedValue()
    vi.spyOn(fileApi, 'delete').mockResolvedValue({ message: 'deleted' })
    vi.spyOn(fileApi, 'previewObjectUrl').mockResolvedValue('blob:fixture-only')
    const model = ref('')
    const busy: boolean[] = []
    const wrapper = mount({
      render: () => h(FileUpload, {
        category, refId: 'fixture', modelValue: model.value,
        'onUpdate:modelValue': (value: string) => { model.value = value },
        onUploadingChange: (value: boolean) => { busy.push(value) },
      }),
    })
    disposals.push(() => wrapper.unmount())
    await vi.dynamicImportSettled()
    await flushPromises()
    expect(wrapper.find('input[type="file"]').exists()).toBe(true)
    const receipt = new File(['fixture bytes'], 'receipt.pdf', { type: 'application/pdf' })
    const input = wrapper.get('input[type="file"]')
    Object.defineProperty(input.element, 'files', { configurable: true, value: [receipt] })
    await input.trigger('change')
    await flushPromises()
    expect(fileApi.upload).toHaveBeenCalledExactlyOnceWith(expect.any(FormData))
    const data = vi.mocked(fileApi.upload).mock.calls[0]![0]
    expect((data.get('file') as File).name).toBe('receipt.pdf')
    expect(await (data.get('file') as File).text()).toBe('fixture bytes')
    expect(data.get('category')).toBe(category)
    expect(data.get('ref_id')).toBe('fixture')
    expect(model.value).toBe(JSON.stringify([path]))
    expect(busy).toEqual([true, false])
    await wrapper.get('[aria-label="下载附件 receipt.pdf"]').trigger('click')
    expect(fileApi.download).toHaveBeenCalledExactlyOnceWith(path)
    await wrapper.get('[aria-label="移除附件 receipt.pdf"]').trigger('click')
    expect(model.value).toBe('[]')
    expect(fileApi.delete).not.toHaveBeenCalled()
    expect(fileApi.previewObjectUrl).not.toHaveBeenCalled()
  },
)
