// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'

const loads = vi.hoisted(() => ({ dialog: 0, calendar: 0, shelf: 0, upload: 0, transactionsPage: 0, templatesPage: 0 }))

vi.mock('./TransactionDialog.vue', () => {
  loads.dialog++
  return { __esModule: true, default: { render: () => h('span', 'transaction dialog') } }
})
vi.mock('./TransactionCalendar.vue', () => {
  loads.calendar++
  return {
    __esModule: true,
    default: defineComponent({
      props: { initialDate: String, preview: Boolean },
      emits: ['select'],
      setup(props, { emit, expose }) {
        expose({ loadData: async () => 'success' as const })
        return () => h('button', {
          'data-month': props.initialDate,
          'data-preview': String(props.preview),
          onClick: () => emit('select', '2026-11-04'),
        }, 'transaction calendar')
      },
    }),
  }
})
vi.mock('./TransactionDraftShelf.vue', () => {
  loads.shelf++
  return { __esModule: true, default: { render: () => h('span', 'transaction draft shelf') } }
})
vi.mock('./FileUpload.vue', () => {
  loads.upload++
  return { __esModule: true, default: { render: () => h('span', 'file upload') } }
})
vi.mock('./TransactionsPage.vue', () => {
  loads.transactionsPage++
  return { __esModule: true, default: { render: () => h('span', 'transactions page') } }
})
vi.mock('./TemplatesPage.vue', () => {
  loads.templatesPage++
  return { __esModule: true, default: { render: () => h('span', 'templates page') } }
})

import * as transactions from './index'

describe('transaction public entry loading boundary', () => {
  it('keeps query imports free of UI modules and loads only the rendered component', async () => {
    expect(typeof transactions.transactionQueries.list).toBe('function')
    expect(typeof transactions.transactionSpendingNote).toBe('function')
    expect(transactions).toHaveProperty('FileUpload')
    expect(loads).toEqual({ dialog: 0, calendar: 0, shelf: 0, upload: 0, transactionsPage: 0, templatesPage: 0 })
    expect(transactions).not.toHaveProperty('TransactionsPage')
    expect(transactions).not.toHaveProperty('TemplatesPage')
    const calendar = ref<{ loadData: () => Promise<'success'> } | null>(null)
    const select = vi.fn()
    const wrapper = mount({
      render: () => h(transactions.TransactionCalendar, {
        ref: calendar, initialDate: '2026-11', preview: true, role: 'region', onSelect: select,
      }),
    })
    try {
      await flushPromises()
      expect(wrapper.text()).toBe('transaction calendar')
      expect(loads).toEqual({ dialog: 0, calendar: 1, shelf: 0, upload: 0, transactionsPage: 0, templatesPage: 0 })
      expect(wrapper.get('button').attributes()).toMatchObject({
        'data-month': '2026-11', 'data-preview': 'true', role: 'region',
      })
      expect(await calendar.value?.loadData()).toBe('success')
      await wrapper.get('button').trigger('click')
      expect(select).toHaveBeenCalledExactlyOnceWith('2026-11-04')
    } finally {
      wrapper.unmount()
    }
  })
})
