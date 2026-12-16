// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createPinia } from 'pinia'
import { VueQueryPlugin } from '@tanstack/vue-query'
import ui from '@nuxt/ui/vue-plugin'
import DesignSystemProvider from '@/design-system/DesignSystemProvider.vue'
import { bindSessionPort } from '@/platform/session/port'
import { ledgerQueryClient } from '@/platform/query'
import { accountApi } from '@/modules/accounts'
import { reminderApi } from './reminderApi'
import ReminderPage from './pages/ReminderPage.vue'
import { calendarFile, calendarPreview, downloadCalendar } from './reminderCalendar'

const row = { id: 'r1', name: '张三', account_id: '账户', remark: '秘密', amount: 123456,
  payment_day: 31, advance_days: 3, is_enabled: true }
const now = new Date(2028, 1, 1)
let wrapper: VueWrapper | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  ledgerQueryClient.clear()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('闰月按本地日期截断，时间戳 UTC，UID 稳定且隐藏业务信息', () => {
  const preview = calendarPreview(row, now)!
  expect(preview).toEqual({ date: '2028-02-29', alarm: '2028-02-26', days: 3 })
  const file = calendarFile(row.id, preview, new Date('2028-02-01T07:05:00+08:00'))
  const uid = (id: string) => calendarFile(id, preview).content.match(/UID:(.+)/)?.[1]
  expect(uid('r2')).not.toEqual(uid('r1'))
  expect(uid('a\r\nSUMMARY:private')).toMatch(/^[a-f0-9]{32}@reminders.personal-ledger.invalid$/)
  expect(file.name).toBe('reminder-20280229.ics')
  expect(file.content).toContain('UID:e7835124cc37dde4a91cf8d8778009df@')
  expect(file.content).toContain('DTSTAMP:20280131T230500Z\r\n')
  expect(file.content).toContain('DTSTART:20280229T090000\r\n')
  expect(file.content).toContain('TRIGGER:-P3D\r\n')
  expect(file.content).toMatch(/END:VCALENDAR\r\n$/)
  expect(file.content).not.toMatch(/张三|秘密|账户|123456|RRULE/)
  for (const line of file.content.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
  expect(calendarPreview(row, new Date(2027, 1, 27, 17))?.days).toBe(0)
  expect(calendarPreview({ ...row, payment_day: 1 }, new Date(2027, 11, 30))?.date).toBe('2028-01-01')
  expect(calendarPreview({ ...row, start_date: '2028-03-01T00:00:00+08:00' }, now)?.date).toBe('2028-03-31')
})

it('跨夏令时保持当地上午九点，错过提前预告后回退到当天', () => {
  const march = { ...row, payment_day: 11, advance_days: 4 }
  expect(calendarPreview(march, new Date(2026, 2, 7, 8, 30))?.alarm).toBe('2026-03-07')
  const fallback = calendarPreview(march, new Date(2026, 2, 7, 9))!
  expect(fallback.alarm).toBe('2026-03-11')
  expect(calendarFile(march.id, fallback).content).toContain('TRIGGER:PT0S')
})

it('拒绝无效、停用、结清、今天及超过截止日的提醒', () => {
  for (const fields of [{ id: '' }, { is_enabled: false }, { payment_day: 1 }, { payment_day: 32 },
    { current_balance: 0 }, { paid_off_at: '2028-01-01' }, { advance_days: -1 }, { advance_days: 1.5 },
    { start_date: '2027-02-29' }, { target_date: '2028-02-28' }]) {
    expect(calendarPreview({ ...row, ...fields }, now)).toBeNull()
  }
})

it('下载异常释放资源并向上传递失败', () => {
  vi.useFakeTimers()
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
  const release = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => { throw Error('blocked') })
  expect(() => downloadCalendar({ name: 'test.ics', content: 'fixture' })).toThrow('blocked')
  expect(document.querySelector('a')).toBeNull()
  vi.runAllTimers()
  expect(release).toHaveBeenCalledWith('blob:test')
})

it.each(['取消', '切换账本', '下载'])('单笔预览后%s', async mode => {
  const session = { accessToken: 'fixture', userId: 7, sessionGeneration: 3,
    refresh: async () => false, clearSession() {}, onExpired() {} }
  bindSessionPort(session)
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 })
  vi.spyOn(reminderApi, 'getList').mockResolvedValue([{ ...row, payment_day: new Date().getDate() === 1 ? 2 : 1,
    loan_type: 'other', total_paid: 0, interest_paid: 0, created_at: '', evidence: '', color: '' }])
  vi.spyOn(reminderApi, 'getDebtSummary').mockResolvedValue(null as never)
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/reminders', component: ReminderPage }] })
  await router.push('/reminders')
  wrapper = mount({ render: () => h(DesignSystemProvider, null, { default: () => h(ReminderPage, { active: true }) }) }, {
    attachTo: document.body,
    global: { plugins: [createPinia(), router, ui, [VueQueryPlugin, { queryClient: ledgerQueryClient }]] },
  })
  await flushPromises()
  await wrapper.get('button[aria-label="导出日历 张三"]').trigger('click')
  const action = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
    .find(b => b.textContent?.trim() === (mode === '取消' ? '取消' : '下载 .ics'))
  await vi.waitFor(() => expect(action()?.disabled).toBe(false))
  expect(click).not.toHaveBeenCalled()
  if (mode === '切换账本') session.sessionGeneration++
  action()!.click()
  await flushPromises()
  expect(click).toHaveBeenCalledTimes(mode === '下载' ? 1 : 0)
})
