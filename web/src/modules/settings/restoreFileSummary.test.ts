import { expect, it } from 'vitest'
import { summarizeRestoreFile } from './restoreFileSummary'
import { restoreFileWarnings } from './restoreSession'

it('F33 distinguishes missing fields, empty collections, and attachment manifests', () => {
  const missing = summarizeRestoreFile({ version: '2.4', transactions: [] })
  expect(missing.ranges).toEqual([{ key: 'transactions', label: '交易', detail: '0 项' }])
  expect(missing.attachmentNotice).toContain('不能依靠此文件找回丢失的附件')
  expect(missing.compatibility.join(' ')).toContain('现有物品数据将保留')
  const nullable = summarizeRestoreFile({ version: '2.8', accounts: null, attachments: null })
  expect(nullable.ranges).toEqual([
    { key: 'accounts', label: '账户', detail: '空列表' },
    { key: 'attachments', label: '附件文件', detail: '未包含文件内容' },
  ])
  expect(nullable.attachmentNotice).not.toContain('空目录')
  const emptyManifest = summarizeRestoreFile({ version: '2.11', attachments: [] })
  expect(emptyManifest.attachmentNotice).toContain('当前附件替换为空目录')
})

it('F33 includes only actual optional ranges and keeps incomplete fields explicitly unconfirmed', () => {
  const summary = summarizeRestoreFile({
    version: '2.11', user_profile: { nickname: 'fixture' }, notification_settings: {},
    inventory_items: [], inventory_initialized: false, accounts: 'invalid',
  })
  expect(summary.ranges.map(range => range.label)).toContain('个人资料')
  expect(summary.ranges.map(range => range.label)).toContain('提醒偏好')
  expect(summary.ranges.find(range => range.key === 'accounts')?.detail).toBe('格式待校验')
  expect(summary.compatibility.join(' ')).toContain('物品管理数据字段不完整')
  expect(summary.compatibility.join(' ')).not.toContain('现有物品数据将保留')
  expect(summary.compatibility.join(' ')).toContain('通知地址、密钥和渠道开关仍使用当前设置')
})

it('F33 keeps legacy duplicate-entry risk visible without implementation terminology', () => {
  for (const archive of [{ version: '2.4' }, { version: '2.11', transactions: [{ source: 'import' }] }]) {
    const warnings = restoreFileWarnings(archive).join(' ')
    expect(warnings).toContain('重复入账')
    expect(warnings).not.toContain('历史指纹')
  }
})
