const listRanges = [
  ['accounts', '账户'], ['categories', '交易分类'], ['transactions', '交易'],
  ['budgets', '预算'], ['budget_revisions', '预算调整记录'], ['net_worth_decisions', '净资产决策记录'],
  ['reminders', '还款提醒'], ['lendings', '借贷'], ['lending_records', '借贷收还记录'],
  ['debt_plans', '负债计划'], ['debt_operations', '负债操作记录'], ['debt_allocations', '负债分配记录'],
  ['repayment_requests', '还款记录'], ['templates', '记账模板'], ['tags', '标签'],
  ['family_members', '家庭成员'], ['ai_reports', 'AI 报告'], ['account_logs', '账户变动记录'],
  ['notification_logs', '通知记录'], ['attachments', '附件文件'],
  ['inventory_categories', '物品分类'], ['inventory_items', '物品'], ['inventory_batches', '物品批次'],
  ['inventory_requests', '物品操作记录'],
] as const

export function summarizeRestoreFile(value: unknown) {
  const data = value as Record<string, unknown>
  const contains = (key: string) => Object.prototype.hasOwnProperty.call(data, key)
  const ranges: { key: string; label: string; detail: string }[] = []
  for (const [key, label] of listRanges) {
    if (!contains(key)) continue
    const entries = data[key]
    ranges.push({
      key, label,
      detail: Array.isArray(entries) ? `${entries.length} 项` : entries === null ? key === 'attachments' ? '未包含文件内容' : '空列表' : '格式待校验',
    })
  }
  for (const [key, label] of [['user_profile', '个人资料'], ['notification_settings', '提醒偏好']] as const) {
    if (contains(key) && data[key] !== null) {
      ranges.push({ key, label, detail: typeof data[key] === 'object' && !Array.isArray(data[key]) ? '已包含' : '格式待校验' })
    }
  }
  if (contains('inventory_initialized')) {
    ranges.push({
      key: 'inventory_initialized', label: '物品管理状态',
      detail: typeof data.inventory_initialized === 'boolean' ? data.inventory_initialized ? '已启用' : '未启用' : '格式待校验',
    })
  }
  const inventoryFields = ['inventory_categories', 'inventory_items', 'inventory_batches', 'inventory_requests', 'inventory_initialized']
  const inventoryCount = inventoryFields.filter(contains).length
  const compatibility = [
    '这里只汇总文件中可识别的字段，不替代恢复校验；未列出的范围不能视为已经备份。',
    inventoryCount === 0 ? '本文件未包含物品管理数据，现有物品数据将保留。'
      : inventoryCount === inventoryFields.length ? '本文件包含物品管理数据，将按文件内容恢复。'
        : '物品管理数据字段不完整，能否恢复须以文件校验结果为准。',
    '提醒偏好与发送渠道配置分别处理；通知地址、密钥和渠道开关仍使用当前设置。',
  ]
  const attachments = data.attachments
  const attachmentNotice = Array.isArray(attachments)
    ? attachments.length === 0 ? '附件列表为空，恢复会将当前附件替换为空目录。请先确认现有附件已备份。'
      : '本文件包含附件内容，将替换当前附件。若账本恢复后提示“附件待恢复”，请先处理附件再核对结果，勿重复恢复。'
    : '未识别到附件文件内容，不能依靠此文件找回丢失的附件。请先确认所需附件另有备份。'
  return { version: String(data.version), ranges, compatibility, attachmentNotice }
}
