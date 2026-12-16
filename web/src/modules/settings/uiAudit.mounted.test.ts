// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, reactive } from 'vue'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { VueQueryPlugin } from '@tanstack/vue-query'
import ui from '@nuxt/ui/vue-plugin'
import DesignSystemProvider from '@/design-system/DesignSystemProvider.vue'
import { bindSessionPort } from '@/platform/session/port'
import { createLedgerQueryClient } from '@/platform/query'
import { deferred } from '@/test/componentScript'
import * as generated from '@/contracts/generated/ledger'
import { accountApi } from '@/modules/accounts'
import { backupApi, reconciliationApi, transactionImportApi } from '@/modules/data-tools'
import { notificationApi } from './notificationApi'
import { authApi, profileApi, apiTokenApi } from '@/modules/identity'
import SettingsPage from './pages/SettingsPage.vue'
import RestoreBackupDialog from './RestoreBackupDialog.vue'

const disposals: (() => void)[] = []
const profile = { id: 7, username: 'fixture', nickname: '模拟资料', email: '', avatar: '', bio: '', created_at: '2026-11-01' }
const backupSettings = { enabled: false, frequency: 'daily' as const, hour: 3, max_backups: 10 }
const notificationSettings = {
  id: 1, user_id: 7, created_at: '', updated_at: '',
  enabled: false, wecom_enabled: false, wecom_webhook: '', dingtalk_enabled: false, dingtalk_webhook: '',
  dingtalk_secret: '', email_enabled: false, smtp_host: '', smtp_port: 587, smtp_user: '', smtp_password: '',
  smtp_from: '', email_to: '', webhook_enabled: false, webhook_url: '', webhook_secret: '',
  notify_payment_due: true, notify_budget_alert: true, notify_lending_due: true,
  notify_inventory_expiry: true, notify_login: false,
  notify_annual_report: true, advance_days: 3,
}
const token = { id: 1, name: '模拟设备', token_prefix: 'fixture', scopes: ['ledger:read' as const], last_used_at: null, expires_at: null, created_at: '' }
const imported = {
  id: 'fixture-import', filename: 'fixture.csv', format: 'csv' as const, status: 'committed' as const,
  total_rows: 2, valid_rows: 2, invalid_rows: 0, duplicate_rows: 0, created_rows: 2, rolled_back_rows: 0,
  rows: [], rows_truncated: false, created_at: '2026-11-01T10:00:00Z', expires_at: '2026-11-02T10:00:00Z',
}

beforeEach(() => {
  bindSessionPort({
    accessToken: 'fixture', userId: 7, sessionGeneration: 1,
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
  vi.spyOn(profileApi, 'get').mockResolvedValue(profile)
  vi.spyOn(generated, 'listTransactions').mockResolvedValue({ code: 0, message: 'ok', data: { list: [], total: 0, page: 1, page_size: 1 } })
  vi.spyOn(accountApi, 'getList').mockResolvedValue({ list: [], total_assets: 0, total_liabilities: 0, net_assets: 0 })
  vi.spyOn(apiTokenApi, 'list').mockResolvedValue({ list: [] })
  vi.spyOn(backupApi, 'settings').mockResolvedValue(backupSettings)
  vi.spyOn(backupApi, 'files').mockResolvedValue({ files: [] })
  vi.spyOn(notificationApi, 'getSettings').mockResolvedValue(notificationSettings)
  localStorage.clear()
})

afterEach(() => {
  disposals.splice(0).forEach(dispose => dispose())
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  localStorage.clear()
})

async function page(component = SettingsPage) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/settings', component }] })
  const client = createLedgerQueryClient()
  await router.push('/settings')
  const wrapper = mount(defineComponent({ setup: () => () => h(DesignSystemProvider, null, { default: () => h(RouterView) }) }), {
    attachTo: document.body,
    global: { plugins: [router, createPinia(), ui, [VueQueryPlugin, { queryClient: client }]] },
  })
  disposals.push(() => { wrapper.unmount(); client.clear(); client.unmount() })
  await flushPromises()
  return { wrapper, client, body: new DOMWrapper(document.body) }
}

async function open(view: Awaited<ReturnType<typeof page>>, label: string) {
  await view.wrapper.get(`button[aria-label="${label}"]`).trigger('click')
  await flushPromises()
  return view.body.get('[role="dialog"]')
}

it('F02 provides focusable file buttons that activate the hidden input', async () => {
  vi.spyOn(transactionImportApi, 'list').mockResolvedValue({ list: [] })
  const view = await page()
  const dialog = await open(view, '交易导入')
  const chooser = dialog.findAll('button').find(button => button.text().includes('选择交易'))!
  expect(chooser).toBeDefined()
  const activation = vi.spyOn(dialog.get('input[type="file"]').element as HTMLInputElement, 'click')
  await chooser.trigger('click')
  expect(activation).toHaveBeenCalledTimes(1)
  await dialog.get('[aria-label="关闭交易导入"]').trigger('click')
  await flushPromises()
  const profileDialog = await open(view, '编辑个人信息')
  const upload = profileDialog.findAll('button').find(button => button.text().includes('上传头像'))!
  expect(upload).toBeDefined()
  const uploadActivation = vi.spyOn(profileDialog.get('input[type="file"]').element as HTMLInputElement, 'click')
  await upload.trigger('click')
  expect(uploadActivation).toHaveBeenCalledTimes(1)
})

it('F04 retries a failed restore environment without enabling a restore write', async () => {
  vi.mocked(profileApi.get).mockRejectedValueOnce(Error('fixture offline')).mockResolvedValue(profile)
  const send = vi.spyOn(generated, 'restoreBackup')
  const view = await page(RestoreBackupDialog as typeof SettingsPage)
  const retry = view.body.findAll('button').find(button => button.text() === '重试')!
  expect((retry.element as HTMLButtonElement).matches(':disabled')).toBe(false)
  expect(retry.element.closest('fieldset[disabled]')).toBeNull()
  expect((view.body.findAll('button').find(button => button.text() === '开始恢复')!.element as HTMLButtonElement).disabled).toBe(true)
  await retry.trigger('click')
  await flushPromises()
  expect(view.body.text()).toContain('选择 JSON 备份文件')
  expect(send).not.toHaveBeenCalled()
})

it('F04 retries an unreadable local restore record without sending a restore', async () => {
  vi.spyOn(localStorage, 'getItem').mockImplementationOnce(() => { throw Error('fixture storage unavailable') })
  const send = vi.spyOn(generated, 'restoreBackup')
  const view = await page(RestoreBackupDialog as typeof SettingsPage)
  expect(view.body.get('[role="alert"]').text()).toContain('无法读取上次恢复记录')
  await view.body.findAll('button').find(button => button.text() === '重新读取恢复环境')!.trigger('click')
  await flushPromises()
  expect(view.body.find('[role="alert"]').exists()).toBe(false)
  expect(view.body.text()).toContain('选择 JSON 备份文件')
  expect(send).not.toHaveBeenCalled()
})

it.each([null, [], [{ filename: 'fixture-backup.json', size: 128, created_at: '2026-11-01' }]])('F08 normalizes backup files %j before query subscriptions render the list', async files => {
  vi.mocked(backupApi.files).mockResolvedValue({ files } as unknown as Awaited<ReturnType<typeof backupApi.files>>)
  const view = await page()
  const dialog = await open(view, '自动备份')
  expect(dialog.text()).toContain('保留备份数量')
  const cached = view.client.getQueryCache().getAll().find(query => query.queryKey[3] === 'backupFiles')
  expect(cached?.state.data).toEqual({ files: files ?? [] })
})

it.each(['offline', 'malformed'])('F08 reports a %s backup list failure and allows retry independently of settings', async failure => {
  if (failure === 'offline') vi.mocked(backupApi.files).mockRejectedValueOnce(Error('fixture offline'))
  else vi.mocked(backupApi.files).mockResolvedValueOnce({ files: 'invalid' } as unknown as Awaited<ReturnType<typeof backupApi.files>>)
  const view = await page()
  const dialog = await open(view, '自动备份')
  expect(dialog.get('[role="alert"]').text()).toContain('已加载的备份配置仍可保存')
  expect((dialog.findAll('button').find(button => button.text() === '保存设置')!.element as HTMLButtonElement).disabled).toBe(false)
  await dialog.findAll('button').find(button => button.text() === '重试文件列表')!.trigger('click')
  await flushPromises()
  expect(dialog.find('[role="alert"]').exists()).toBe(false)
})

it('F10 names switches, exposes state and supports keyboard channel selection', async () => {
  const view = await page()
  const dialog = await open(view, '通知设置')
  const toggle = dialog.get('[role="switch"][aria-label="启用通知"]')
  expect(toggle.attributes('aria-checked')).toBe('false')
  await toggle.trigger('click')
  expect(toggle.attributes('aria-checked')).toBe('true')
  const channels = dialog.get('[role="group"][aria-label="通知渠道"]')
  await channels.findAll('button')[0]!.trigger('keydown', { key: 'ArrowRight' })
  expect(channels.findAll('button')[1]!.attributes('aria-pressed')).toBe('true')
  expect(dialog.text()).toContain('启用钉钉')
  expect(document.activeElement).toBe(channels.findAll('button')[1]!.element)
  await channels.findAll('button')[1]!.trigger('keydown', { key: 'End' })
  expect(channels.findAll('button')[3]!.attributes('aria-pressed')).toBe('true')
  await channels.findAll('button')[3]!.trigger('keydown', { key: 'Home' })
  expect(channels.findAll('button')[0]!.attributes('aria-pressed')).toBe('true')
  const tabKey = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true, bubbles: true })
  channels.findAll('button')[0]!.element.dispatchEvent(tabKey)
  expect(tabKey.defaultPrevented).toBe(false)
  expect(channels.findAll('button')[0]!.attributes('aria-pressed')).toBe('true')
  for (const control of dialog.findAll('[role="switch"]')) {
    expect(control.attributes('aria-label')).toBeTruthy()
    expect(['true', 'false']).toContain(control.attributes('aria-checked'))
  }
})

it('F10 exposes backup switch state and changes the frequency with arrow, Home and End keys', async () => {
  const view = await page()
  const dialog = await open(view, '自动备份')
  const toggle = dialog.get('[role="switch"][aria-label="启用自动备份"]')
  expect(toggle.attributes('aria-checked')).toBe('false')
  await toggle.trigger('click')
  expect(toggle.attributes('aria-checked')).toBe('true')
  const frequencies = dialog.get('[role="group"][aria-label="备份周期"]')
  await frequencies.findAll('button')[0]!.trigger('keydown', { key: 'ArrowLeft' })
  expect(frequencies.findAll('button')[2]!.attributes('aria-pressed')).toBe('true')
  await frequencies.findAll('button')[2]!.trigger('keydown', { key: 'Home' })
  expect(frequencies.findAll('button')[0]!.attributes('aria-pressed')).toBe('true')
  await frequencies.findAll('button')[0]!.trigger('keydown', { key: 'End' })
  expect(frequencies.findAll('button')[2]!.attributes('aria-pressed')).toBe('true')
})

it('F29 keeps an initial token read failure distinct from an empty list', async () => {
  vi.mocked(apiTokenApi.list).mockRejectedValueOnce(Error('fixture offline'))
  const view = await page()
  const dialog = await open(view, 'API Token')
  expect(dialog.get('[role="alert"]').text()).toContain('读取令牌列表失败')
  expect(dialog.text()).not.toContain('暂无令牌')
  await dialog.findAll('button').find(button => button.text() === '重新读取令牌')!.trigger('click')
  await flushPromises()
  expect(dialog.text()).toContain('暂无令牌')
})

it('F29 shows a token read failure and keeps old rows visibly stale until retry succeeds', async () => {
  vi.mocked(apiTokenApi.list).mockResolvedValueOnce({ list: [token] }).mockRejectedValueOnce(Error('fixture offline')).mockResolvedValue({ list: [] })
  const view = await page()
  let dialog = await open(view, 'API Token')
  expect(dialog.text()).toContain('模拟设备')
  await dialog.get('[aria-label="关闭API Token 管理"]').trigger('click')
  await flushPromises()
  dialog = await open(view, 'API Token')
  expect(dialog.get('[role="alert"]').text()).toContain('读取')
  expect(dialog.text()).toContain('模拟设备')
  expect(dialog.text()).toContain('旧')
  await dialog.findAll('button').find(button => button.text().includes('重新读取令牌'))!.trigger('click')
  await flushPromises()
  expect(dialog.text()).toContain('暂无令牌')
  expect(dialog.find('[role="alert"]').exists()).toBe(false)
})

it.each(['编辑个人信息', '通知设置', '自动备份'])('F30 protects unsaved %s edits and permits continuing or discarding', async label => {
  const view = await page()
  const dialog = await open(view, label)
  if (label === '编辑个人信息') await dialog.get('input[name="profileForm-nickname"]').setValue('未保存的资料')
  else if (label === '通知设置') await dialog.get('button[role="switch"]').trigger('click')
  else await dialog.get('select[name="autoBackupForm-hour"]').setValue('8')
  await dialog.get(`button[aria-label="关闭${label === '自动备份' ? '自动备份设置' : label}"]`).trigger('click')
  await flushPromises()
  expect(view.body.text()).toContain('放弃未保存的修改')
  await view.body.findAll('button').find(button => button.text() === '继续编辑')!.trigger('click')
  await flushPromises()
  expect(view.body.findAll('[role="dialog"]')).toHaveLength(1)
  await dialog.get(`button[aria-label="关闭${label === '自动备份' ? '自动备份设置' : label}"]`).trigger('click')
  await flushPromises()
  await view.body.findAll('button').find(button => button.text() === '放弃修改')!.trigger('click')
  await flushPromises()
  expect(view.body.find('[role="dialog"]').exists()).toBe(false)
})

it('F30 closes a clean or reverted profile draft directly', async () => {
  const view = await page()
  let dialog = await open(view, '编辑个人信息')
  await dialog.get('[aria-label="关闭编辑个人信息"]').trigger('click')
  await flushPromises()
  expect(view.body.find('[role="dialog"]').exists()).toBe(false)
  dialog = await open(view, '编辑个人信息')
  await dialog.get('input[name="profileForm-nickname"]').setValue('临时输入')
  await dialog.get('input[name="profileForm-nickname"]').setValue(profile.nickname)
  await dialog.get('[aria-label="关闭编辑个人信息"]').trigger('click')
  await flushPromises()
  expect(view.body.find('[role="dialog"]').exists()).toBe(false)
})

it('F30 routes Escape through dirty confirmation and lets Escape return to editing', async () => {
  const view = await page()
  const dialog = await open(view, '编辑个人信息')
  await dialog.get('input[name="profileForm-nickname"]').setValue('未保存的资料')
  await dialog.trigger('keydown', { key: 'Escape' })
  await flushPromises()
  expect(view.body.text()).toContain('放弃未保存的修改')
  const dialogs = view.body.findAll('[role="dialog"]')
  const confirmation = dialogs[dialogs.length - 1]!
  await confirmation.trigger('keydown', { key: 'Escape' })
  await flushPromises()
  expect(view.body.findAll('[role="dialog"]')).toHaveLength(1)
  expect(dialog.get('input[name="profileForm-nickname"]').element).toHaveProperty('value', '未保存的资料')
})

it('F31 validates the profile form, ignores IME submission and prevents duplicate saves', async () => {
  const pending = deferred<typeof profile>()
  const save = vi.spyOn(profileApi, 'update').mockReturnValue(pending.promise)
  const view = await page()
  const dialog = await open(view, '编辑个人信息')
  const form = dialog.get('form')
  expect(dialog.get('button[type="submit"]').attributes('form')).toBe(form.attributes('id'))
  await dialog.get('input[type="email"]').setValue('invalid-email')
  await form.trigger('submit')
  expect(save).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(dialog.get('input[type="email"]').element)
  await dialog.get('input[type="email"]').setValue('fixture@example.invalid')
  await form.trigger('compositionstart')
  const compositionEnter = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, cancelable: true, bubbles: true })
  dialog.get('input[type="email"]').element.dispatchEvent(compositionEnter)
  expect(compositionEnter.defaultPrevented).toBe(true)
  await form.trigger('submit')
  expect(save).not.toHaveBeenCalled()
  await form.trigger('compositionend')
  await form.trigger('submit')
  await form.trigger('submit')
  expect(save).toHaveBeenCalledTimes(1)
  pending.resolve({ ...profile, email: 'fixture@example.invalid' })
  await flushPromises()
  expect(view.body.find('[role="dialog"]').exists()).toBe(false)
})

it('F31 validates required passwords, length, confirmation, IME and duplicate submissions', async () => {
  const pending = deferred<void>()
  const save = vi.spyOn(authApi, 'changePassword').mockReturnValue(pending.promise)
  const view = await page()
  const dialog = await open(view, '修改密码')
  const form = dialog.get('form')
  expect(dialog.get('button[type="submit"]').attributes('form')).toBe(form.attributes('id'))
  const current = dialog.get('input[name="passwordForm-oldPassword"]')
  const next = dialog.get('input[name="passwordForm-newPassword"]')
  const confirmation = dialog.get('input[name="passwordForm-confirmPassword"]')
  await form.trigger('submit')
  expect(save).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(current.element)
  await current.setValue('fixture-old-password')
  await next.setValue('short')
  await confirmation.setValue('short')
  await form.trigger('submit')
  expect(save).not.toHaveBeenCalled()
  await next.setValue('fixture-new-password')
  await confirmation.setValue('fixture-mismatch')
  await form.trigger('submit')
  expect(save).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(confirmation.element)
  await next.setValue('fixture-mismatch')
  expect((confirmation.element as HTMLInputElement).validity.customError).toBe(false)
  await form.trigger('compositionstart')
  await form.trigger('submit')
  expect(save).not.toHaveBeenCalled()
  await form.trigger('compositionend')
  await form.trigger('submit')
  await form.trigger('submit')
  expect(save).toHaveBeenCalledTimes(1)
  pending.resolve()
  await flushPromises()
  expect(dialog.text()).toContain('修改成功')
})

it('F02 provides the same file button for selecting another import file', async () => {
  vi.spyOn(transactionImportApi, 'list').mockResolvedValue({ list: [imported] })
  vi.spyOn(transactionImportApi, 'get').mockResolvedValue(imported)
  const view = await page()
  const dialog = await open(view, '交易导入')
  const input = dialog.get('input[type="file"]')
  const activation = vi.spyOn(input.element as HTMLInputElement, 'click')
  const chooser = dialog.findAll('button').find(button => button.text() === '选择其他文件')!
  expect(chooser.attributes('type')).toBe('button')
  await chooser.trigger('click')
  expect(activation).toHaveBeenCalledTimes(1)
})

it('announces an all-duplicate import once inside the sheet and offers no rollback', async () => {
  const skipped = { ...imported, duplicate_rows: 2, created_rows: 0,
    expires_at: new Date(Date.now() + 60_000).toISOString() }
  vi.spyOn(transactionImportApi, 'list').mockResolvedValue({ list: [skipped] })
  vi.spyOn(transactionImportApi, 'get').mockResolvedValue(skipped)
  const dialog = await open(await page(), '交易导入')
  expect(dialog.get('[role=status]').text()).toBe('未新增交易，已跳过重复记录。')
  expect(dialog.get('[aria-label="批次统计"]').text()).toContain('已导入0')
  expect(dialog.text()).not.toContain('撤销本次导入')
})

it('F32 displays the exact import deadline and disables expired rollback', async () => {
  vi.spyOn(transactionImportApi, 'list').mockResolvedValue({ list: [imported] })
  vi.spyOn(transactionImportApi, 'get').mockResolvedValue(imported)
  const rollback = vi.spyOn(transactionImportApi, 'rollback')
  const view = await page()
  const dialog = await open(view, '交易导入')
  expect(dialog.get('time').attributes('datetime')).toBe(imported.expires_at)
  expect(dialog.text()).toContain('已过期')
  const action = dialog.findAll('button').find(button => button.text().includes('撤销'))!
  expect((action.element as HTMLButtonElement).disabled).toBe(true)
  await action.trigger('click')
  expect(rollback).not.toHaveBeenCalled()
})

it.each(['future', 'unknown'])('F32 handles a %s import deadline without promising an incorrect undo window', async deadline => {
  const current = { ...imported, expires_at: deadline === 'future' ? new Date(Date.now() + 60_000).toISOString() : 'invalid-date' }
  vi.spyOn(transactionImportApi, 'list').mockResolvedValue({ list: [current] })
  vi.spyOn(transactionImportApi, 'get').mockResolvedValue(current)
  const rollback = vi.spyOn(transactionImportApi, 'rollback').mockResolvedValue({ ...current, status: 'rolled_back' })
  const view = await page()
  const dialog = await open(view, '交易导入')
  const action = dialog.findAll('button').find(button => button.text() === '撤销本次导入')!
  expect((action.element as HTMLButtonElement).disabled).toBe(deadline === 'unknown')
  if (deadline === 'future') {
    await action.trigger('click')
    await flushPromises()
    expect(rollback).toHaveBeenCalledTimes(1)
    expect(dialog.text()).toContain('已撤销')
  } else {
    expect(dialog.text()).toContain('尚未确认撤销截止时间')
    await action.trigger('click')
    expect(rollback).not.toHaveBeenCalled()
  }
})

it('F32 disables rollback when the displayed batch expires while the dialog stays open', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.setSystemTime(new Date('2026-11-04T08:00:00Z'))
  const current = { ...imported, expires_at: '2026-11-04T08:00:02Z' }
  vi.spyOn(transactionImportApi, 'list').mockResolvedValue({ list: [current] })
  vi.spyOn(transactionImportApi, 'get').mockResolvedValue(current)
  const rollback = vi.spyOn(transactionImportApi, 'rollback')
  const view = await page()
  const dialog = await open(view, '交易导入')
  const action = dialog.findAll('button').find(button => button.text() === '撤销本次导入')!
  expect((action.element as HTMLButtonElement).disabled).toBe(false)
  await vi.advanceTimersByTimeAsync(2_001)
  await flushPromises()
  expect((action.element as HTMLButtonElement).disabled).toBe(true)
  expect(dialog.text()).toContain('已过期')
  await action.trigger('click')
  expect(rollback).not.toHaveBeenCalled()
})

it('F33 summarizes only recognized file ranges and keeps restore risks visible without sending', async () => {
  const send = vi.spyOn(generated, 'restoreBackup')
  const view = await page(RestoreBackupDialog as typeof SettingsPage)
  const input = view.body.get('input[type="file"]')
  const selected = new File([], 'fixture-backup.json', { type: 'application/json' })
  vi.spyOn(selected, 'text').mockResolvedValue(JSON.stringify({
    version: '2.4', accounts: [{ id: 1 }], transactions: [{ id: 1 }, { id: 2 }], attachments: [{ id: 1 }],
  }))
  Object.defineProperty(input.element, 'files', { configurable: true, value: [selected] })
  await input.trigger('change')
  await flushPromises()
  const scope = view.body.get('[aria-label="本文件包含的数据"]')
  expect(scope.text()).toContain('账户')
  expect(scope.text()).toContain('1')
  expect(scope.text()).toContain('交易')
  expect(scope.text()).toContain('2')
  expect(scope.text()).not.toContain('预算')
  expect(view.body.text()).toContain('覆盖')
  expect(view.body.text()).toContain('请先保存当前备份')
  expect(view.body.text()).toContain('重复入账')
  expect(view.body.text()).toContain('附件待恢复')
  expect(view.body.get('details').text()).toContain('兼容详情')
  expect(send).not.toHaveBeenCalled()
  vi.mocked(selected.text).mockResolvedValue('broken')
  await input.trigger('change')
  await flushPromises()
  expect(view.body.find('[aria-label="本文件包含的数据"]').exists()).toBe(false)
})

it('requires an active bill target and shows warnings without writing on preview', async () => {
  const account = { id: 'active', name: '日常', type: 'cash' as const, icon: '', color: '', initial_balance: 0, current_balance: 0, total_paid: 0, sort_order: 0, is_archived: false }
  vi.mocked(accountApi.getList).mockResolvedValue({
    list: [account, { ...account, id: 'archived', name: '归档账户', is_archived: true }],
    total_assets: 0, total_liabilities: 0, net_assets: 0,
  })
  vi.spyOn(transactionImportApi, 'list').mockResolvedValue({ list: [] })
  const preview = vi.spyOn(transactionImportApi, 'preview').mockRejectedValueOnce(Error('文件无效')).mockResolvedValue({
    ...imported, status: 'previewed', format: 'alipay', created_rows: 0, duplicate_rows: 1,
    rows: [{ row: 2, type: 'expense', amount: 1.23, transaction_date: '2026-11-01', account: '日常',
      valid: true, duplicate: false, warnings: ['疑似重复，请核对'] }],
  })
  const commit = vi.spyOn(transactionImportApi, 'commit')
  const dialog = await open(await page(), '交易导入')
  const button = (label: string) => dialog.findAll('button').find(item => item.text() === label)!
  await button('微信支付 / 支付宝').trigger('click')
  await flushPromises()
  expect(dialog.text()).not.toContain('归档账户')
  const input = dialog.get('input[type=file]')
  expect(input.attributes('accept')).toContain('.xlsx')
  const file = new File(['synthetic'], 'bill.csv')
  Object.defineProperty(input.element, 'files', { value: [file] })
  await input.trigger('change')
  expect(button('生成预览').attributes('disabled')).toBeDefined()
  await dialog.get('select[name=bill-account]').setValue('active')
  await button('生成预览').trigger('click')
  await flushPromises()
  expect(button('生成预览').attributes('disabled')).toBeUndefined()
  await button('生成预览').trigger('click')
  await flushPromises()
  expect(preview).toHaveBeenCalledWith(file, expect.anything(), 'active')
  expect(dialog.text()).toContain('支付宝 · 目标账户 日常')
  expect(dialog.text()).toContain('疑似重复，请核对')
  const read = vi.spyOn(reconciliationApi, 'page').mockResolvedValue({
    id: imported.id, revision: 'v1', offset: 0, total: 2, review_rows: 1, duplicate_rows: 1, new_rows: 0, invalid_rows: 0,
    rows: (['review', 'duplicate'] as const).map((state, index) => ({
      row: index + 2, state, account: '日常', type: 'expense', amount: 1.23, transaction_date: '2026-11-01', remark: '早餐',
      matches: state === 'duplicate' ? [] : [{ id: 'existing', account: '日常', amount: 1.23, transaction_date: '2026-11-01', remark: '早点', linkable: true }],
    })),
  })
  const submit = vi.spyOn(reconciliationApi, 'commit').mockResolvedValue({
    ...imported, format: 'alipay', created_rows: 0, duplicate_rows: 1, linked_rows: 1,
  })
  expect(button('确认导入 1 条')).toBeUndefined()
  await button('逐笔对账').trigger('click')
  await flushPromises()
  expect(read).toHaveBeenCalledWith(imported.id, 0, expect.objectContaining({ _sessionGeneration: 1 }))
  expect(button('确认提交')).toBeUndefined()
  await dialog.get('input[type=radio]').setValue()
  await button('核对提交明细').trigger('click')
  await button('返回修改').trigger('click')
  expect(submit).not.toHaveBeenCalled()
  await button('核对提交明细').trigger('click')
  await button('确认提交').trigger('click')
  await flushPromises()
  expect(submit).toHaveBeenCalledWith(imported.id, {
    revision: 'v1', decisions: [{ row: 2, action: 'link', transaction_id: 'existing' }],
  }, expect.objectContaining({ _sessionGeneration: 1 }))
  expect(dialog.get('[aria-label="批次统计"]').text()).toContain('关联1')
  expect(dialog.text()).toContain('对账完成，未新增交易')
  expect(commit).not.toHaveBeenCalled()
})

it('closes the bill on identity change and ignores a late reconciliation commit', async () => {
  const session = reactive({
    accessToken: 'fixture', userId: 7, sessionGeneration: 1,
    refresh: async () => false, clearSession() {}, onExpired() {},
  })
  bindSessionPort(session)
  const batch = { ...imported, status: 'validated' as const, format: 'wechat' as const, total_rows: 1, valid_rows: 1, created_rows: 0,
    rows: [{ row: 1, type: 'income', amount: 2, account: '零钱', valid: true, duplicate: false, transaction_date: '2026-11-01' }] }
  vi.spyOn(transactionImportApi, 'list').mockResolvedValue({ list: [batch] })
  vi.spyOn(transactionImportApi, 'get').mockResolvedValue(batch)
  vi.spyOn(reconciliationApi, 'page').mockResolvedValue({
    id: batch.id, revision: 'r', offset: 0, total: 1, review_rows: 0, duplicate_rows: 0, new_rows: 1, invalid_rows: 0,
    rows: [{ ...batch.rows[0]!, state: 'new', remark: '模拟', matches: [] }],
  })
  const late = deferred()
  const submit = vi.spyOn(reconciliationApi, 'commit').mockReturnValue(late.promise)
  const view = await page()
  const dialog = await open(view, '交易导入')
  for (const label of ['逐笔对账', '核对提交明细', '确认提交']) {
    await dialog.findAll('button').find(button => button.text() === label)!.trigger('click')
    await flushPromises()
  }
  expect(submit).toHaveBeenCalledTimes(1)
  expect(submit.mock.calls[0]![1]).toEqual({ revision: 'r', decisions: [] })
  session.sessionGeneration++
  session.userId = 8
  await flushPromises()
  late.resolve({ ...batch, status: 'committed', created_rows: 1 })
  await flushPromises()
  expect(view.body.find('[role=dialog]').exists()).toBe(false)
  expect(view.body.text()).not.toContain(batch.filename)
  expect(view.client.getQueryCache().getAll().some(query =>
    (query.state.data as { status?: string })?.status === 'committed')).toBe(false)
})
