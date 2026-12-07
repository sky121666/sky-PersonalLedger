import { beforeAll, expect, test } from 'vitest'
import { document, schemaValidator } from './testing/schemaValidator'
import { aiReport, backupArchive, debtOperation, netWorth, reminder } from './testing/wireFixtures'

let validate: Awaited<ReturnType<typeof schemaValidator>>

beforeAll(async () => { validate = await schemaValidator() })

function accepts(name: string, value: unknown) {
  expect(document.components.schemas, `Missing schema ${name}`).toHaveProperty(name)
  return validate({ $ref: `#/components/schemas/${name}` }, value)
}

test('debt capabilities retain both contract and reminder policy versions without inventing cash-interest support', () => {
  const capabilities = {
    contract_version: 1, multiple_plans: true, explicit_allocation: true, reversal: true,
    backup_version: '2.5', managed_accounts: 'new_accounts_only', external_cash_interest: false,
    operation_history: true, reminder_spending_policy_version: 1
  }
  expect(accepts('DebtCapabilities', capabilities)).toBe(true)
  expect(accepts('DebtCapabilities', { ...capabilities, contract_version: 2 })).toBe(false)
  expect(accepts('DebtCapabilities', { ...capabilities, reminder_spending_policy_version: 2 })).toBe(false)
})

test('debt commands keep idempotency keys, decimal allocation fields and strict reversal payloads', () => {
  const payment = {
    account_id: 'debt-1', source_kind: 'account', source_account_id: 'cash-1',
    amount: 12.34, allocations: [{ plan_id: 'plan-1', principal: 10, booked_interest: 2.34, cash_interest: 0 }],
    unplanned_amount: 0, unapplied_amount: 0, idempotency_key: 'original-payment-key'
  }
  expect(accepts('DebtPaymentRequest', payment)).toBe(true)
  expect(accepts('DebtPaymentRequest', { ...payment, amount: '12.34' })).toBe(false)
  expect(accepts('DebtPaymentRequest', { ...payment, idempotency_key: '' })).toBe(false)
  expect(accepts('DebtReverseRequest', { idempotency_key: 'original-reversal-key' })).toBe(true)
  expect(accepts('DebtReverseRequest', { idempotency_key: 'original-reversal-key', version: 7 })).toBe(false)
})

test('reminder payments preserve both legacy requests and explicit version-one spending policy', () => {
  expect(accepts('RecordReminderPaymentRequest', { amount: 12.34, idempotency_key: 'legacy-key' })).toBe(true)
  const payment = {
    amount: 12.34, principal_amount: 10, interest_amount: 2.34, account_id: 'cash-1',
    idempotency_key: 'policy-key', spending_policy_version: 1,
    principal_spending_mode: 'on_payment', interest_spending_mode: 'already_recorded'
  }
  expect(accepts('RecordReminderPaymentRequest', payment)).toBe(true)
  expect(accepts('RecordReminderPaymentRequest', { ...payment, spending_policy_version: 2 })).toBe(false)
})

test('net worth keeps nullable candidate amounts, numeric decision revisions and distinct hash fields', () => {
  const candidate = {
    source_type: 'reminder', source_id: 'reminder-1', source_revision: 'a'.repeat(64),
    decision_revision: 0, title: '未确认余额', side: '', amount: null,
    deleted: false, can_include: false, decision: 'pending'
  }
  expect(accepts('NetWorthCandidate', candidate)).toBe(true)
  expect(accepts('NetWorthCandidate', { ...candidate, amount: '12.34' })).toBe(false)
  const decision = {
    source_type: 'reminder', source_id: 'reminder-1', source_revision: 'a'.repeat(64),
    expected_revision: 0, decision: 'represented', represented_by_type: 'account',
    represented_by_id: 'account-1', represented_by_revision: 'b'.repeat(64)
  }
  expect(accepts('NetWorthDecisionRequest', decision)).toBe(true)
  expect(accepts('NetWorthDecisionRequest', { ...decision, expected_revision: '0' })).toBe(false)
  expect(accepts('NetWorthDecisionRequest', { ...decision, source_revision: 'short' })).toBe(false)
})

test('cookie authentication permits omitted refresh tokens and publishes mode and CSRF headers', () => {
  expect(accepts('AuthTokens', { access_token: 'access', expires_in: 900 })).toBe(true)
  expect(accepts('AuthTokens', { access_token: 'access', refresh_token: 'native', expires_in: 900 })).toBe(true)
  expect(accepts('RefreshAuthRequest', {})).toBe(true)
  for (const path of ['/auth/login', '/auth/init', '/auth/refresh', '/auth/logout']) {
    const parameters = document.paths[path]?.post?.parameters ?? []
    const names = parameters.map((parameter: { name?: string; $ref?: string }) =>
      parameter.name ?? document.components.parameters[parameter.$ref!.split('/').pop()!].name)
    expect(names).toContain('X-Refresh-Token-Mode')
    if (path.endsWith('refresh') || path.endsWith('logout')) expect(names).toContain('X-CSRF-Token')
  }
})

test('reminder and lending patches allow clearing supported fields without allowing a null name', () => {
  expect(accepts('PatchReminderRequest', { amount: null, billing_day: null, account_id: null, evidence: null })).toBe(true)
  expect(accepts('PatchReminderRequest', { name: null })).toBe(false)
  expect(accepts('PatchLendingRequest', { interest_rate: null, due_date: null, remark: null })).toBe(true)
  expect(accepts('PatchLendingRequest', { contact_name: null })).toBe(false)
  expect(accepts('CreateLendingRequest', { type: 'lend_out', contact_name: '联系人', principal: 12.34, lend_date: '2026-11-04' })).toBe(false)
})

test('notification settings expose no credential or webhook fields even when those are writable inputs', () => {
  const properties = document.components.schemas.NotificationSetting?.properties ?? {}
  expect(properties).toHaveProperty('notify_login')
  for (const name of ['wecom_webhook', 'dingtalk_webhook', 'dingtalk_secret', 'smtp_password', 'webhook_url', 'webhook_secret']) {
    expect(properties).not.toHaveProperty(name)
    expect(document.components.schemas.UpdateNotificationSettingsRequest?.properties ?? {}).toHaveProperty(name)
  }
})

test('AI requests preserve nullable masking and JSON-string report content', () => {
  const request = { report_type: 'monthly', period_start: '2026-10-01', period_end: '2026-10-31', mask_names: null }
  expect(accepts('GenerateAIReportRequest', request)).toBe(true)
  expect(accepts('GenerateAIReportRequest', { ...request, report_type: 'yearly' })).toBe(false)
  expect(document.components.schemas.AIReport?.properties?.snapshot_json).toMatchObject({ type: 'string' })
  expect(document.components.schemas.AIReport?.properties?.content_json).toMatchObject({ type: 'string' })
})

test('effectful GETs advertise recovery and archive effects separately from pure yearly reports', () => {
  for (const path of ['/ai/reports', '/ai/reports/{id}']) {
    expect(document.paths[path]?.get?.['x-side-effects']).toContain('recover_interrupted_reports')
  }
  expect(document.paths['/ai/reports/generate']?.post?.['x-side-effects'])
    .toEqual(expect.arrayContaining(['persist_report', 'external_provider_request']))
  expect(document.paths['/backup']?.get?.['x-side-effects'])
    .toEqual(expect.arrayContaining(['attachment_storage_write_barrier', 'archive_generation']))
  expect(document.paths['/export/report/yearly']?.get?.['x-side-effects'] ?? []).toEqual([])
  expect(document.components.responses.Auth.headers).toHaveProperty('Set-Cookie')
})

test('annual reports retain twelve named months and empty top-category arrays on a year without transactions', () => {
  const report = {
    year: 2026, total_income: 0, total_expense: 0, net_savings: 0, savings_rate: 0,
    monthly_data: Array.from({ length: 12 }, (_, index) => ({ month: `${index + 1}月`, income: 0, expense: 0, balance: 0 })),
    top_expenses: [], top_incomes: [], transaction_count: 0, average_expense: 0, average_income: 0,
    max_expense_month: '1月', min_expense_month: '1月', best_savings_month: '1月',
    max_single_expense: 0, max_expense_remark: '', active_days: 0, daily_avg_expense: 0
  }
  expect(accepts('YearlyReport', report)).toBe(true)
  expect(accepts('YearlyReport', { ...report, top_expenses: null })).toBe(false)
  expect(accepts('YearlyReport', { ...report, monthly_data: [] })).toBe(false)
})

test('backup archive is an ordinary raw JSON object with authoritative attachments and explicit tombstones', () => {
  expect(document.paths['/backup']?.get?.responses?.['200']?.content?.['application/json']?.schema)
    .toEqual({ $ref: '#/components/schemas/BackupArchive' })
  expect(accepts('BackupAttachment', { relative_path: 'transactions/id/r.txt', size: 1, sha256: 'a'.repeat(64), content_base64: 'YQ==' })).toBe(true)
  expect(document.components.schemas.BackupArchive?.properties).toHaveProperty('budget_revisions')
  expect(document.components.schemas.BackupArchive?.properties).toHaveProperty('net_worth_decisions')
  expect(document.components.schemas.BackupAccount?.required).toContain('deleted_at')
  expect(document.components.schemas.BackupAccount?.properties).not.toHaveProperty('account')
})

test('health preserves version and check details on both healthy and HTTP 503 responses', () => {
  const status = {
    status: 'unhealthy', current_schema_version: 1, database_schema_version: 0,
    checks: { database: { status: 'fail', message: 'database check failed' }, uploads: { status: 'ok' }, backups: { status: 'ok' } }
  }
  expect(accepts('HealthStatus', status)).toBe(true)
  expect(document.paths['/health']?.get?.security).toEqual([])
  expect(document.paths['/health']?.get?.responses?.['503']?.content?.['application/json']?.schema)
    .toEqual({ $ref: '#/components/schemas/HealthErrorResponse' })
})

test.each([
  ['BackupArchive', backupArchive],
  ['AIReport', aiReport],
  ['DebtOperation', debtOperation],
  ['NetWorthSnapshot', netWorth],
  ['Reminder', reminder]
])('real-client fixtures preserve the complete %s response shape', (name, value) => {
  expect(accepts(name, value)).toBe(true)
})
