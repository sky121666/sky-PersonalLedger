// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import LedgerBookmarks from './LedgerBookmarks.vue'
import { bookmark, ledgerOrigin } from './ledgerBookmarks'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

it('只允许规范 HTTPS origin 和本机开发地址，按主机去重', () => {
  expect(ledgerOrigin('https://BOOK.example:443/')).toBe('https://book.example')
  expect(ledgerOrigin('http://127.0.0.1:8000')).toBe('http://127.0.0.1:8000')
  for (const value of ['http://book.example', 'javascript:alert(1)', 'https://user:pass@book.example',
    'https://@book.example', 'https://book.example/..', 'https://book.example/?', 'https://book.example#',
    'https://book.example\\evil', 'https://book.example.', 'https://0x7f000001', 'https://%62ook.example',
    'https://' + location.hostname + ':8888']) expect(() => ledgerOrigin(value)).toThrow()
  const item = bookmark('家用', 'https://book.example', [])
  expect(() => bookmark('其他', 'https://book.example:8443', [item])).toThrow()
  expect(() => bookmark('家用', 'https://other.example', [item])).toThrow()
})

it('手动收藏、预览，只有点选才独立打开，移除后不再出现', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  const view = mount(LedgerBookmarks)
  await view.get('details').trigger('toggle')
  await view.get('input[aria-label="账本名称"]').setValue('家用')
  await view.get('input[aria-label="账本地址"]').setValue('https://BOOK.example/')
  await view.get('form').trigger('submit')
  expect(view.text()).toContain('https://book.example')
  expect(open).not.toHaveBeenCalled()
  await view.get('li button').trigger('click')
  expect(open).toHaveBeenCalledWith('https://book.example', '_blank', 'noopener,noreferrer')
  await view.get('[aria-label="移除家用"]').trigger('click')
  await view.get('details').trigger('toggle')
  expect(view.find('li').exists()).toBe(false)
  expect(open).toHaveBeenCalledTimes(1)
  view.unmount()
})

it('拒绝迟到的旧目标和损坏的本地记录', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  const view = mount(LedgerBookmarks)
  await view.get('input').setValue('家用')
  await view.get('input[aria-label="账本地址"]').setValue('https://book.example')
  await view.get('form').trigger('submit')
  const key = localStorage.key(0)!
  const invalid = JSON.stringify([{ name: '家用', origin: 'https://other.example/?secret' }])
  localStorage.setItem(key, invalid)
  await view.get('li button').trigger('click')
  expect(open).not.toHaveBeenCalled()
  expect(view.get('[role=alert]').text()).toContain('无法读取')
  expect(localStorage.getItem(key)).toBe(invalid)
  view.unmount()
})

it('存储失败不显示新收藏，并保留输入', async () => {
  const view = mount(LedgerBookmarks)
  await view.get('input').setValue('家用')
  await view.get('input[aria-label="账本地址"]').setValue('https://book.example')
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error() } })
  await view.get('form').trigger('submit')
  expect(view.get('[role=alert]').text()).toContain('保存失败')
  expect(view.find('li').exists()).toBe(false)
  expect(view.get('input').element.value).toBe('家用')
  view.unmount()
})
