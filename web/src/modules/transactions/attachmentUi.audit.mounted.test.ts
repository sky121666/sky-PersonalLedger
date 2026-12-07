// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import FileUpload from './FileUpload.vue'
import { fileApi } from './fileApi'

const disposals: (() => void)[] = []
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  vi.restoreAllMocks()
})

describe('F02/F24 attachment action semantics', () => {
  it('provides a native named upload button that opens the existing file input and respects busy state', async () => {
    const wrapper = mount(FileUpload, { props: { category: 'transactions', refId: 'receipt' } })
    disposals.push(() => wrapper.unmount())
    const upload = wrapper.findAll('button').find(button => button.attributes('aria-label') === '上传凭证附件')
    expect(upload?.exists()).toBe(true)
    const input = wrapper.get('input[type="file"]')
    const choose = vi.spyOn(input.element as HTMLInputElement, 'click')
    await upload!.trigger('click')
    expect(choose).toHaveBeenCalledTimes(1)
    await wrapper.setProps({ disabled: true })
    expect(wrapper.find('button[aria-label="上传凭证附件"]').exists()).toBe(false)
  })

  it('offers exactly one clearly named download action for a document and never pretends to preview it', async () => {
    vi.spyOn(fileApi, 'download').mockResolvedValue()
    const preview = vi.spyOn(fileApi, 'previewObjectUrl')
    const wrapper = mount(FileUpload, {
      props: { category: 'transactions', refId: 'receipt', modelValue: '["transactions/receipt/对账单.pdf"]' },
    })
    disposals.push(() => wrapper.unmount())
    const labels = wrapper.findAll('button').map(button => button.attributes('aria-label') || '')
    expect(labels.filter(label => /预览|打开/.test(label))).toEqual([])
    expect(labels.filter(label => label === '下载附件 对账单.pdf')).toHaveLength(1)
    await wrapper.get('[aria-label="下载附件 对账单.pdf"]').trigger('click')
    await flushPromises()
    expect(fileApi.download).toHaveBeenCalledExactlyOnceWith('transactions/receipt/对账单.pdf')
    expect(preview).not.toHaveBeenCalled()
  })

  it('keeps image preview separate from downloading and removing the attachment reference', async () => {
    vi.spyOn(fileApi, 'previewObjectUrl').mockResolvedValue('blob:receipt-preview')
    vi.spyOn(fileApi, 'download').mockResolvedValue()
    const wrapper = mount(FileUpload, {
      props: { category: 'transactions', refId: 'receipt', modelValue: '["transactions/receipt/receipt.png"]' },
      global: { stubs: { AppDialog: { template: '<section><slot /></section>' } } },
    })
    disposals.push(() => wrapper.unmount())
    await flushPromises()
    await wrapper.get('[aria-label="预览附件 receipt.png"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('img[alt="凭证图片预览"]').attributes('src')).toBe('blob:receipt-preview')
    expect(fileApi.download).not.toHaveBeenCalled()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })
})
