import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

type Schema = {
  $ref?: string
  type?: string | string[]
  properties?: Record<string, Schema>
  required?: string[]
  allOf?: Schema[]
  anyOf?: Schema[]
}

const contract = JSON.parse(readFileSync(new URL('../../contracts/openapi.json', import.meta.url), 'utf8')) as {
  components: { schemas: Record<string, Schema> }
}

function resolveSchema(schema: Schema): Schema {
  return schema.$ref ? contract.components.schemas[schema.$ref.split('/').pop()!]! : schema
}

function schemaFields(schema: Schema): { properties: Record<string, Schema>; required: string[] } {
  const resolved = resolveSchema(schema)
  const fields = { properties: { ...resolved.properties }, required: [...resolved.required ?? []] }
  for (const part of resolved.allOf ?? []) {
    const nested = schemaFields(part)
    Object.assign(fields.properties, nested.properties)
    fields.required.push(...nested.required)
  }
  return fields
}

function nullable(schema: Schema): boolean {
  const resolved = resolveSchema(schema)
  return resolved.type === 'null'
    || Array.isArray(resolved.type) && resolved.type.includes('null')
    || (resolved.anyOf ?? []).some(nullable)
}

function goFields(file: string, name: string) {
  const source = readFileSync(new URL(`../../../backend/internal/${file}`, import.meta.url), 'utf8')
  const body = new RegExp(`^type ${name} struct \\{([\\s\\S]*?)^\\}`, 'm').exec(source)?.[1]
  expect(body, `${file}: missing struct ${name}`).toBeDefined()
  return body!.split('\n').flatMap(line => {
    const field = /^\s*\w+\s+([^`]+?)\s+`([^`]+)`/.exec(line)
    const tag = field?.[2]?.match(/json:"([^"]+)"/)?.[1]
    if (!field || !tag || tag === '-') return []
    const [jsonName, ...options] = tag.split(',')
    return [{ name: jsonName!, type: field[1]!.trim(), optional: options.includes('omitempty') }]
  })
}

test.each([
  ['model/models.go', 'Account', 'Account'],
  ['model/models.go', 'Category', 'Category'],
  ['model/models.go', 'Tag', 'Tag'],
  ['model/models.go', 'Transaction', 'Transaction'],
  ['model/models.go', 'QuickTemplate', 'QuickTemplate'],
  ['model/models.go', 'Budget', 'BudgetRecord'],
  ['model/family_member.go', 'FamilyMember', 'FamilyMember'],
  ['model/budget_revision.go', 'BudgetRevision', 'BudgetRevision'],
  ['service/ai_inventory.go', 'InventoryRecognizeCandidate', 'InventoryRecognizeCandidate'],
  ['model/inventory.go', 'InventoryAppearance', 'InventoryAppearance'],
  ['model/inventory.go', 'InventoryCategory', 'InventoryCategory'],
  ['model/inventory.go', 'InventoryItem', 'InventoryItem'],
  ['model/inventory.go', 'InventoryBatch', 'StockBatch'],
  ['service/upload.go', 'UploadResult', 'UploadResult'],
  ['service/backup_scheduler.go', 'BackupFileInfo', 'BackupFileInfo'],
  ['service/transaction_import.go', 'TransactionImportRow', 'TransactionImportRow'],
  ['service/transaction_import.go', 'TransactionImportPreview', 'TransactionImportPreview'],
  ['repository/budget_revision.go', 'BudgetMonthMetadata', 'BudgetMonthMetadata'],
  ['service/family_member.go', 'FamilyMemberSummary', 'FamilyMemberSummary'],
  ['service/family_member.go', 'FamilyStatisticsCategory', 'FamilyStatisticsCategory'],
  ['model/debt.go', 'DebtPlan', 'DebtPlan'],
  ['model/debt.go', 'DebtOperation', 'DebtOperation'],
  ['model/debt.go', 'DebtAllocation', 'DebtAllocation'],
  ['model/models.go', 'Reminder', 'Reminder'],
  ['model/models.go', 'Lending', 'Lending'],
  ['model/models.go', 'LendingRecord', 'LendingRecord'],
  ['model/models.go', 'AccountLog', 'AccountLog'],
  ['model/models.go', 'NotificationSetting', 'NotificationSetting'],
  ['service/debt.go', 'DebtOperationDetails', 'DebtOperationDetails'],
  ['service/lending.go', 'LendingSummary', 'LendingSummary'],
  ['service/statistics.go', 'OverviewResponse', 'StatisticsOverview'],
  ['service/statistics.go', 'CategoryStatItem', 'CategoryStatisticsItem'],
  ['service/statistics.go', 'CategoryStatResponse', 'CategoryStatistics'],
  ['service/statistics.go', 'TrendItem', 'StatisticsTrendItem'],
  ['service/statistics.go', 'TrendResponse', 'StatisticsTrend'],
  ['service/statistics.go', 'AssetTrendItem', 'AssetTrendItem'],
  ['service/statistics.go', 'AssetTrendResponse', 'AssetTrend'],
  ['service/export.go', 'YearlyReport', 'YearlyReport'],
  ['service/export.go', 'MonthlyData', 'MonthlyReportData'],
  ['service/export.go', 'CategoryStat', 'ReportCategoryStat'],
  ['service/net_worth.go', 'NetWorthCandidate', 'NetWorthCandidate'],
  ['service/net_worth.go', 'NetWorthTarget', 'NetWorthTarget'],
  ['service/net_worth.go', 'NetWorthResponse', 'NetWorthSnapshot'],
  ['service/ai_provider.go', 'AIProviderResponse', 'AIProvider'],
  ['service/ai_provider.go', 'AIProviderPresetResponse', 'AIProviderPreset'],
  ['service/ai_report.go', 'AIReportResponse', 'AIReport'],
  ['service/ai_report_scheduler.go', 'AIReportScheduleSettings', 'AIReportScheduleSettings'],
  ['service/ai_report_scheduler.go', 'AIReportScheduleRunResult', 'AIReportScheduleRunResult'],
  ['service/health.go', 'HealthStatus', 'HealthStatus'],
  ['service/health.go', 'HealthCheck', 'HealthCheck'],
  ['service/backup.go', 'UserProfileBackup', 'BackupUserProfile'],
  ['service/backup_notification.go', 'NotificationSettingsBackup', 'BackupNotificationSettings'],
  ['service/backup_attachments.go', 'BackupAttachment', 'BackupAttachment'],
  ['service/backup_codec.go', 'backupAccount', 'BackupAccount'],
  ['service/backup_codec.go', 'backupCategory', 'BackupCategory'],
  ['service/backup_codec.go', 'backupBudget', 'BackupBudget'],
  ['service/backup_codec.go', 'backupLending', 'BackupLending'],
  ['service/backup_codec.go', 'backupLendingRecord', 'BackupLendingRecord'],
  ['service/backup_codec.go', 'backupQuickTemplate', 'BackupTemplate'],
  ['service/backup_codec.go', 'backupTag', 'BackupTag'],
  ['service/backup_codec.go', 'backupFamilyMember', 'BackupFamilyMember'],
  ['service/backup_codec.go', 'backupAIReport', 'BackupAIReport'],
  ['service/backup_codec.go', 'backupAccountLog', 'BackupAccountLog'],
  ['service/backup_codec.go', 'backupNotificationLog', 'BackupNotificationLog'],
  ['service/backup_inventory.go', 'backupInventoryCategory', 'BackupInventoryCategory'],
  ['service/backup_inventory.go', 'backupInventoryItem', 'BackupInventoryItem'],
  ['service/backup_inventory.go', 'backupInventoryBatch', 'BackupInventoryBatch'],
  ['service/backup_inventory.go', 'backupInventoryRequest', 'BackupInventoryRequest'],
  ['service/backup_budget_net.go', 'backupBudgetRevision', 'BackupBudgetRevision'],
  ['service/backup_budget_net.go', 'backupNetWorthDecision', 'BackupNetWorthDecision']
])('%s %s retains all public JSON fields and pointer nullability in %s', (file, structName, schemaName) => {
  const fields = goFields(file, structName)
  const schema = contract.components.schemas[schemaName]
  expect(schema, `Missing schema ${schemaName}`).toBeDefined()
  const published = schemaFields(schema!)
  expect(Object.keys(published.properties).sort()).toEqual(fields.map(field => field.name).sort())
  expect([...new Set(published.required)].sort()).toEqual(fields.filter(field => !field.optional).map(field => field.name).sort())
  for (const field of fields) {
    const property = published.properties[field.name]!
    if (field.type.startsWith('*') && !field.optional) {
      expect(nullable(property), `${schemaName}.${field.name} must preserve JSON null`).toBe(true)
    }
    if (field.type === 'money.Amount') {
      expect(resolveSchema(property).type, `${schemaName}.${field.name} must remain decimal JSON money`).toBe('number')
    }
  }
})

test.each([
  ['backupTransaction', 'BackupTransaction', 'backupSpendingTransaction'],
  ['backupReminder', 'BackupReminder', 'backupSpendingReminder']
])('%s archive preserves base fields, version additions and tombstones in %s', (baseName, schemaName, spendingName) => {
  const fields = [
    ...goFields('service/backup_codec.go', baseName),
    ...goFields('service/backup_spending.go', spendingName),
    ...(baseName === 'backupTransaction' ? goFields('service/backup_import_dedup.go', 'backupImportTransaction') : [])
  ]
  const published = schemaFields(contract.components.schemas[schemaName]!)
  expect(Object.keys(published.properties).sort()).toEqual(fields.map(field => field.name).sort())
  for (const field of fields) {
    if (field.type === 'backupDeletedAt' || field.type === 'backupImportFingerprint' || field.type.startsWith('*') && !field.optional) {
      expect(nullable(published.properties[field.name]!), `${schemaName}.${field.name} must retain explicit null`).toBe(true)
    }
  }
  expect(published.required).toContain('deleted_at')
  if (baseName === 'backupTransaction') expect(published.required).toContain('import_fingerprint')
})

test.each([
  'InventoryBatchInput',
  'CreateInventoryBatchRequest',
  'UpdateInventoryBatchRequest',
])('%s constrains inventory quantity to at most two decimals within backend limits', (schemaName) => {
  const quantity = contract.components.schemas[schemaName]?.properties?.quantity as Schema & {
    exclusiveMinimum?: number
    maximum?: number
    multipleOf?: number
  }
  expect(quantity).toBeDefined()
  expect(quantity.exclusiveMinimum).toBe(0)
  expect(quantity.maximum).toBe(1000000)
  expect(quantity.multipleOf).toBe(0.01)
})
