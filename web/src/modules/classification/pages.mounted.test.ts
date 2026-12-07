// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { defineComponent, h, reactive, type Component } from 'vue'
import { VueQueryPlugin } from '@tanstack/vue-query'
import ui from '@nuxt/ui/vue-plugin'
import DesignSystemProvider from '@/design-system/DesignSystemProvider.vue'
import { bindSessionPort } from '@/platform/session/port'
import { currentQueryIdentity, ledgerQueryClient } from '@/platform/query'
import { toast } from '@/composables/useToast'
import { deferred } from '@/test/componentScript'
import CategoryView from './pages/CategoryPage.vue'
import TagView from './pages/TagPage.vue'
import { categoryApi, type Category } from './categoryApi'
import { tagApi, type Tag } from './tagApi'
import { classificationQueries } from './index'

const session = reactive({ userId: 7 as number | null, sessionGeneration: 3 })
const disposals: (() => void)[] = []
const category: Category = { id: 'food', name: '历史餐饮', type: 'expense', icon: 'utensils',
  color: '#007aff', is_system: false, sort_order: 0 }
const tag: Tag = { id: 'trip', user_id: 7, name: '旅行', icon: 'tag', color: '#007aff',
  is_system: false, used_count: 4, created_at: '', updated_at: '' }

beforeEach(() => {
  session.userId = 7
  session.sessionGeneration = 3
  bindSessionPort({
    accessToken: 'fixture', get userId() { return session.userId },
    get sessionGeneration() { return session.sessionGeneration },
    refresh: async () => true, clearSession() {}, onExpired() {},
  })
  vi.spyOn(categoryApi, 'getList').mockResolvedValue([category])
  vi.spyOn(tagApi, 'list').mockResolvedValue([tag])
  vi.spyOn(toast, 'success').mockImplementation(() => 0)
  vi.spyOn(toast, 'error').mockImplementation(() => 0)
})
afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  ledgerQueryClient.clear()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

async function page(component: Component) {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/', component }, { path: '/transactions', component: { template: '<div />' } },
  ] })
  await router.push('/')
  const wrapper = mount(defineComponent({
    setup: () => () => h(DesignSystemProvider, null, { default: () => h(component) }),
  }), { attachTo: document.body,
    global: { plugins: [router, ui, [VueQueryPlugin, { queryClient: ledgerQueryClient }]], stubs: { IconPicker: true } } })
  disposals.push(() => wrapper.unmount())
  await flushPromises()
  return wrapper
}

describe('mounted classification pages through their legacy bridges', () => {
  it('shares public category and tag options with imperative reads of the same fresh data', async () => {
    await page(CategoryView)
    await page(TagView)
    expect(await ledgerQueryClient.fetchQuery(classificationQueries.categories(currentQueryIdentity(), 'expense'))).toEqual([category])
    expect(await ledgerQueryClient.fetchQuery(classificationQueries.tags(currentQueryIdentity()))).toEqual([tag])
    expect(categoryApi.getList).toHaveBeenCalledTimes(1)
    expect(tagApi.list).toHaveBeenCalledTimes(1)
  })
  it.each([['categories', CategoryView], ['tags', TagView]] as const)('keeps %s pending until the owner is confirmed', async (domain, component) => {
    session.userId = null
    const wrapper = await page(component)
    const read = domain === 'categories' ? categoryApi.getList : tagApi.list
    expect(read).not.toHaveBeenCalled()
    expect(wrapper.get('[role="status"]').text()).toContain('正在确认当前用户')
    expect(wrapper.text()).not.toContain('暂无支出分类')
    expect(wrapper.text()).not.toContain('还没有标签')
    session.userId = 7
    await flushPromises()
    expect(read).toHaveBeenCalledTimes(1)
    const config = domain === 'categories'
      ? vi.mocked(categoryApi.getList).mock.calls[0]?.[1] : vi.mocked(tagApi.list).mock.calls[0]?.[0]
    expect(config).toEqual({ _sessionGeneration: 3, signal: expect.any(AbortSignal) })
  })

  it('cancels the old tab query and never renders its late categories', async () => {
    const expense = deferred<Category[]>()
    vi.mocked(categoryApi.getList).mockReturnValueOnce(expense.promise)
      .mockResolvedValue([{ ...category, id: 'salary', name: '工资', type: 'income' }])
    const wrapper = await page(CategoryView)
    const signal = vi.mocked(categoryApi.getList).mock.calls[0]?.[1]?.signal
    await wrapper.findAll('button').find(button => button.text() === '收入')!.trigger('click')
    await flushPromises()
    expect(signal?.aborted).toBe(true)
    expect(wrapper.text()).toContain('工资')
    expense.resolve([category])
    await flushPromises()
    expect(wrapper.text()).not.toContain('历史餐饮')
  })

  it.each([
    ['disabled', '分类已停用，历史记录保留原分类'],
    ['deleted', '删除成功'],
    [undefined, '分类已移出可选列表'],
  ] as const)('retains retirement feedback for action %s and refetches once', async (action, message) => {
    vi.spyOn(categoryApi, 'delete').mockResolvedValue(action ? { action } : undefined as never)
    const wrapper = await page(CategoryView)
    vi.mocked(categoryApi.getList).mockResolvedValue([])
    await wrapper.get('[aria-label="删除分类 历史餐饮"]').trigger('click')
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.textContent).toContain('不会重算历史')
    expect(dialog.textContent).toContain('历史交易保留原分类')
    const confirm = Array.from(dialog.querySelectorAll('button')).find(button => button.textContent?.trim() === '确认')!
    confirm.click()
    await flushPromises()
    expect(categoryApi.delete).toHaveBeenCalledExactlyOnceWith('food')
    expect(categoryApi.getList).toHaveBeenCalledTimes(2)
    expect(toast.success).toHaveBeenCalledWith(message)
    expect(wrapper.find('[aria-label="删除分类 历史餐饮"]').exists()).toBe(false)
  })

  it('keeps a failed tag edit open and submits the original trimmed payload on retry', async () => {
    vi.spyOn(tagApi, 'update').mockRejectedValueOnce(Error('fixture offline')).mockResolvedValue(tag)
    const wrapper = await page(TagView)
    expect(wrapper.get('a').text()).toContain('已用于 4 笔交易')
    await wrapper.get('[aria-label="编辑标签 旅行"]').trigger('click')
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input[name="name"]')!
    input.value = '  出游  '
    input.dispatchEvent(new Event('input', { bubbles: true }))
    const save = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
      .find(button => button.textContent?.trim() === '保存标签')!
    save().click()
    await flushPromises()
    expect(toast.error).toHaveBeenCalledWith('fixture offline')
    expect(input.value).toBe('  出游  ')
    expect(tagApi.list).toHaveBeenCalledTimes(1)
    save().click()
    await flushPromises()
    expect(tagApi.update).toHaveBeenNthCalledWith(2, 'trip', { name: '出游', icon: 'tag', color: '#007aff' })
    expect(tagApi.list).toHaveBeenCalledTimes(2)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('keeps tag history text and prevents duplicate removals while the request is pending', async () => {
    const pending = deferred()
    vi.spyOn(tagApi, 'delete').mockReturnValue(pending.promise)
    const wrapper = await page(TagView)
    await wrapper.get('[aria-label="删除标签 旅行"]').trigger('click')
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.textContent).toContain('历史交易中的文字标签会保留')
    const remove = Array.from(dialog.querySelectorAll('button')).find(button => button.textContent?.trim() === '删除')!
    remove.click()
    remove.click()
    await flushPromises()
    expect(tagApi.delete).toHaveBeenCalledExactlyOnceWith('trip')
    pending.resolve(undefined)
    await flushPromises()
    expect(tagApi.list).toHaveBeenCalledTimes(2)
  })

  it('binds late-dispatched category and tag query functions to their original session generation', async () => {
    await page(CategoryView)
    await page(TagView)
    const queries = ledgerQueryClient.getQueryCache().getAll()
    expect(queries).toHaveLength(2)
    const originals = queries.map(query => ({ queryKey: query.queryKey, queryFn: query.options.queryFn }))
    session.sessionGeneration = 4
    await flushPromises()
    const controller = new AbortController()
    for (const original of originals) {
      if (typeof original.queryFn !== 'function') throw Error('missing real query function')
      await original.queryFn({ client: ledgerQueryClient, queryKey: original.queryKey, signal: controller.signal, meta: undefined } as never)
    }
    expect(categoryApi.getList).toHaveBeenLastCalledWith('expense', { _sessionGeneration: 3, signal: controller.signal })
    expect(tagApi.list).toHaveBeenLastCalledWith({ _sessionGeneration: 3, signal: controller.signal })
  })
})

describe('classification editor form interactions', () => {
  it('names the income and expense group and exposes the selected type', async () => {
    const wrapper = await page(CategoryView)
    const group = wrapper.get('[role="group"][aria-label="分类收支类型"]')
    expect(group.get('button[aria-pressed="true"]').text()).toBe('支出')
    await group.findAll('button').find(button => button.text() === '收入')!.trigger('click')
    expect(group.get('button[aria-pressed="true"]').text()).toBe('收入')
  })

  it.each([
    ['分类', CategoryView, categoryApi],
    ['标签', TagView, tagApi],
  ] as const)('associates %s name validation with its real form and focuses the invalid field', async (label, component, api) => {
    vi.spyOn(api, 'create').mockRejectedValue(Error('unexpected create'))
    const wrapper = await page(component)
    await wrapper.get(`[aria-label="添加${label}"]`).trigger('click')
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input[name="name"]')!
    const form = input.form
    expect(form).not.toBeNull()
    const save = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
      .find(button => button.textContent?.trim().startsWith('保存'))!
    expect(save.type).toBe('submit')
    expect(save.form).toBe(form)
    input.value = '   '
    input.dispatchEvent(new Event('input', { bubbles: true }))
    form!.requestSubmit()
    await flushPromises()
    expect(api.create).not.toHaveBeenCalled()
    expect(input.getAttribute('aria-invalid')).toBe('true')
    const errorId = input.getAttribute('aria-describedby')!
    expect(document.getElementById(errorId)?.textContent).toBe(`请输入${label}名称`)
    expect(document.activeElement).toBe(input)
    input.value = '测试名称'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    expect(input.getAttribute('aria-invalid')).not.toBe('true')
  })

  it.each([
    ['分类', CategoryView, categoryApi],
    ['标签', TagView, tagApi],
  ] as const)('protects %s composition, submits via Enter and prevents duplicate pending saves', async (label, component, api) => {
    const pending = deferred()
    const create = vi.spyOn(api, 'create').mockReturnValue(pending.promise)
    const wrapper = await page(component)
    await wrapper.get(`[aria-label="添加${label}"]`).trigger('click')
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input[name="name"]')!
    const form = input.form
    expect(form).not.toBeNull()
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    input.value = '  新名称  '
    input.dispatchEvent(new Event('input', { bubbles: true }))
    const composingEnter = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })
    input.dispatchEvent(composingEnter)
    expect(composingEnter.defaultPrevented).toBe(true)
    form!.requestSubmit()
    await flushPromises()
    expect(create).not.toHaveBeenCalled()
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    await flushPromises()
    const trailingCompositionEnter = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true })
    input.dispatchEvent(trailingCompositionEnter)
    expect(trailingCompositionEnter.defaultPrevented).toBe(true)
    expect(create).not.toHaveBeenCalled()
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    input.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(false)
    form!.requestSubmit()
    form!.requestSubmit()
    await flushPromises()
    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: '新名称' }))
    expect(input.disabled || input.closest('fieldset')?.disabled).toBe(true)
    pending.resolve(label === '分类' ? category : tag)
    await flushPromises()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('keeps historical category icon and color values when saving through the shared editor controls', async () => {
    vi.spyOn(categoryApi, 'update').mockResolvedValue(category)
    const wrapper = await page(CategoryView)
    await wrapper.get('[aria-label="编辑分类 历史餐饮"]').trigger('click')
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!
    expect(dialog.querySelector('.shared-color-picker legend')?.textContent).toBe('分类颜色')
    expect(Array.from(dialog.querySelectorAll('.shared-color-options button')).map(button => button.getAttribute('title'))).toEqual([
      '#EF4444', '#F97316', '#F59E0B', '#84CC16', '#10B981', '#06B6D4',
      '#3B82F6', '#6366F1', '#8B5CF6', '#EC4899', '#64748B', '#71717A',
    ])
    const input = dialog.querySelector<HTMLInputElement>('input[name="name"]')!
    expect(input.classList.contains('ledger-form-control')).toBe(true)
    input.form!.requestSubmit()
    await flushPromises()
    expect(categoryApi.update).toHaveBeenCalledExactlyOnceWith('food', {
      name: '历史餐饮', icon: 'utensils', color: '#007aff',
    })
  })
})

describe('T6 classification recovery and editor continuity', () => {
  beforeEach(() => {
    // happy-dom has no layout; retain the shared dialog's visibility guard.
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
      return (this.isConnected && !this.hidden ? [new DOMRect(0, 0, 120, 40)] : []) as unknown as DOMRectList
    })
  })

  for (const [label, component, api, original] of [
    ['分类', CategoryView, categoryApi, category],
    ['标签', TagView, tagApi, tag],
  ] as const) {
    const queryKey = () => label === '分类'
      ? classificationQueries.categories(currentQueryIdentity(), 'expense').queryKey
      : classificationQueries.tags(currentQueryIdentity()).queryKey
    const read = () => label === '分类' ? vi.mocked(categoryApi.getList) : vi.mocked(tagApi.list)

    it(`${label}: retains loaded rows through background refresh and failure, then retries without duplicate reads`, async () => {
      const wrapper = await page(component)
      const refresh = deferred<any[]>()
      read().mockReturnValueOnce(refresh.promise)
      const refreshing = ledgerQueryClient.refetchQueries({ queryKey: queryKey() })
      await flushPromises()
      expect(wrapper.find(`[aria-label="编辑${label} ${original.name}"]`).exists()).toBe(true)
      expect(wrapper.get('[role="status"]').text()).toContain('正在更新')
      refresh.reject(Error('fixture offline'))
      await refreshing
      await flushPromises()
      expect(wrapper.find(`[aria-label="编辑${label} ${original.name}"]`).exists()).toBe(true)
      expect(wrapper.get('[role="alert"]').text()).toContain('上次成功加载')
      const retry = wrapper.get<HTMLButtonElement>(`[aria-label="重新加载${label}"]`)
      const pending = deferred<any[]>()
      read().mockReturnValueOnce(pending.promise)
      retry.element.focus()
      retry.element.click()
      await flushPromises()
      expect(retry.element.disabled).toBe(true)
      retry.element.click()
      expect(read()).toHaveBeenCalledTimes(3)
      pending.resolve([])
      await flushPromises()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(wrapper.text()).toContain(label === '分类' ? '暂无支出分类' : '还没有标签')
      expect(document.activeElement?.getAttribute('aria-label')).toBe(`${label}列表`)
    })

    it(`${label}: distinguishes first-load failure from empty results and restores retry focus`, async () => {
      read().mockRejectedValueOnce(Error('fixture offline'))
      const wrapper = await page(component)
      expect(wrapper.find('[role="alert"]').exists()).toBe(true)
      expect(wrapper.text()).not.toContain(label === '分类' ? '暂无支出分类' : '还没有标签')
      const retry = wrapper.get<HTMLButtonElement>(`[aria-label="重新加载${label}"]`)
      retry.element.focus()
      retry.element.click()
      await flushPromises()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(wrapper.find(`[aria-label="编辑${label} ${original.name}"]`).exists()).toBe(true)
      expect(document.activeElement?.getAttribute('aria-label')).toBe(`${label}列表`)
    })

    it(`${label}: does not take focus from another control when a retry finishes`, async () => {
      read().mockRejectedValueOnce(Error('fixture offline'))
      const wrapper = await page(component)
      const pending = deferred<any[]>()
      read().mockReturnValueOnce(pending.promise)
      const retry = wrapper.get<HTMLButtonElement>(`[aria-label="重新加载${label}"]`)
      retry.element.focus()
      retry.element.click()
      await flushPromises()
      const create = wrapper.get<HTMLButtonElement>(`[aria-label="添加${label}"]`).element
      create.focus()
      pending.resolve([])
      await flushPromises()
      expect(document.activeElement).toBe(create)
    })

    it(`${label}: focuses the name on open and cancels without changing the original, restoring the trigger`, async () => {
      const update = vi.spyOn(api, 'update').mockRejectedValue(Error('unexpected update'))
      const wrapper = await page(component)
      const trigger = wrapper.get<HTMLButtonElement>(`[aria-label="编辑${label} ${original.name}"]`)
      trigger.element.focus()
      await trigger.trigger('click')
      await flushPromises()
      const input = document.querySelector<HTMLInputElement>('[role="dialog"] input[name="name"]')!
      expect(document.activeElement).toBe(input)
      input.value = '尚未保存的修改'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      const cancel = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
        .find(button => button.textContent?.trim() === '取消')
      expect(cancel).toBeDefined()
      cancel!.click()
      await flushPromises()
      expect(document.querySelector('[role="dialog"]')).toBeNull()
      expect(document.activeElement).toBe(trigger.element)
      expect(update).not.toHaveBeenCalled()
      await trigger.trigger('click')
      expect(document.querySelector<HTMLInputElement>('[role="dialog"] input[name="name"]')!.value).toBe(original.name)
    })

    it(`${label}: shows a persistent save error, keeps input, and locks cancel and duplicate submissions while saving`, async () => {
      const pending = deferred()
      const update = vi.spyOn(api, 'update').mockRejectedValueOnce(Error('保存暂时不可用')).mockReturnValueOnce(pending.promise)
      const wrapper = await page(component)
      await wrapper.get(`[aria-label="编辑${label} ${original.name}"]`).trigger('click')
      const input = document.querySelector<HTMLInputElement>('[role="dialog"] input[name="name"]')!
      input.value = '  修改后的名称  '
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.form!.requestSubmit()
      await flushPromises()
      expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain('保存暂时不可用')
      expect(input.value).toBe('  修改后的名称  ')
      input.form!.requestSubmit()
      input.form!.requestSubmit()
      await flushPromises()
      const cancel = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
        .find(button => button.textContent?.trim() === '取消')!
      expect(cancel.disabled).toBe(true)
      cancel.click()
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await flushPromises()
      expect(document.querySelector('[role="dialog"]')).not.toBeNull()
      expect(update).toHaveBeenCalledTimes(2)
      pending.resolve(original)
      await flushPromises()
      expect(document.querySelector('[role="dialog"]')).toBeNull()
    })

    it(`${label}: keeps failed removal recoverable in its confirmation dialog`, async () => {
      vi.spyOn(api, 'delete').mockRejectedValueOnce(Error('暂时无法移除'))
      const wrapper = await page(component)
      const trigger = wrapper.get<HTMLButtonElement>(`[aria-label="删除${label} ${original.name}"]`)
      trigger.element.focus()
      await trigger.trigger('click')
      const confirm = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
        .find(button => button.textContent?.trim() === (label === '分类' ? '确认' : '删除'))!
      confirm.click()
      await flushPromises()
      expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain('暂时无法移除')
      expect(confirm.disabled).toBe(false)
      const cancel = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
        .find(button => button.textContent?.trim() === '取消')!
      cancel.click()
      await flushPromises()
      expect(document.activeElement).toBe(trigger.element)
      expect(wrapper.find(`[aria-label="编辑${label} ${original.name}"]`).exists()).toBe(true)
    })

    it(`${label}: disables create while identity is unresolved`, async () => {
      session.userId = null
      const wrapper = await page(component)
      const create = wrapper.get<HTMLButtonElement>(`[aria-label="添加${label}"]`).element
      expect(create.disabled).toBe(true)
      create.click()
      await flushPromises()
      expect(document.querySelector('[role="dialog"]')).toBeNull()
      expect(read()).not.toHaveBeenCalled()
    })

    it(`${label}: preserves a historical icon, green color, long name and unsaved draft across all eight appearance combinations`, async () => {
      const longName = '历史名称'.repeat(12) + 'LongUnbrokenName'.repeat(8)
      const historical = { ...original, name: longName, color: '#34c759' }
      if (label === '分类') vi.mocked(categoryApi.getList).mockResolvedValue([historical as Category])
      else vi.mocked(tagApi.list).mockResolvedValue([historical as Tag])
      const update = vi.spyOn(api, 'update').mockResolvedValue(historical as never)
      const wrapper = await page(component)
      expect(wrapper.get('article h2').text()).toBe(longName)
      await wrapper.get(`[aria-label="编辑${label} ${longName}"]`).trigger('click')
      await flushPromises()
      const input = document.querySelector<HTMLInputElement>('[role="dialog"] input[name="name"]')!
      input.value = '未保存的主题切换草稿'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.focus()
      const root = document.documentElement
      const oldTheme = root.getAttribute('data-ledger-theme')
      const oldScheme = root.getAttribute('data-ledger-scheme')
      const oldDark = root.classList.contains('dark')
      disposals.push(() => {
        if (oldTheme === null) root.removeAttribute('data-ledger-theme')
        else root.setAttribute('data-ledger-theme', oldTheme)
        if (oldScheme === null) root.removeAttribute('data-ledger-scheme')
        else root.setAttribute('data-ledger-scheme', oldScheme)
        root.classList.toggle('dark', oldDark)
      })
      // DOM appearance changes exercise continuity, not visual contrast/layout.
      for (const theme of ['classic', 'pearl-lilac', 'mist-blue', 'smoky-rose']) {
        for (const scheme of ['light', 'dark']) {
          root.setAttribute('data-ledger-theme', theme)
          root.setAttribute('data-ledger-scheme', scheme)
          root.classList.toggle('dark', scheme === 'dark')
          await flushPromises()
          expect(document.querySelector('[role="dialog"] input[name="name"]')).toBe(input)
          expect(input.value).toBe('未保存的主题切换草稿')
          expect(document.activeElement).toBe(input)
          expect(read()).toHaveBeenCalledTimes(1)
          expect(update).not.toHaveBeenCalled()
        }
      }
      input.form!.requestSubmit()
      await flushPromises()
      expect(update).toHaveBeenCalledExactlyOnceWith(original.id, {
        name: '未保存的主题切换草稿', icon: original.icon, color: '#34c759',
      })
      expect(historical.name).toBe(longName)
    })
  }

  it('retains system category immutability and system tag delete protection', async () => {
    vi.mocked(categoryApi.getList).mockResolvedValue([{ ...category, is_system: true }])
    vi.mocked(tagApi.list).mockResolvedValue([{ ...tag, is_system: true }])
    const categories = await page(CategoryView)
    expect(categories.text()).toContain('系统预设')
    expect(categories.find('[aria-label="编辑分类 历史餐饮"]').exists()).toBe(false)
    expect(categories.find('[aria-label="删除分类 历史餐饮"]').exists()).toBe(false)
    const tags = await page(TagView)
    const remove = tags.get<HTMLButtonElement>('[aria-label="删除标签 旅行"]')
    expect(remove.element.disabled).toBe(true)
    remove.element.click()
    await flushPromises()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(tags.find('[aria-label="编辑标签 旅行"]').exists()).toBe(true)
  })
})
