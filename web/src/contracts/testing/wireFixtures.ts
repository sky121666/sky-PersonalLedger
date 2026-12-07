import type { AIReport, BackupArchive, DebtOperation, NetWorthSnapshot, Reminder } from '../generated/model'

export const backupArchive = {
  version: '2.8', exported_at: '2026-11-04T00:00:00Z', source_user_id: 1,
  accounts: [], categories: [], transactions: [], budgets: [], reminders: [],
  lendings: [], lending_records: [], templates: [], tags: [], family_members: [],
  ai_reports: [], account_logs: [], notification_logs: [], attachments: null,
  debt_plans: [], debt_operations: [], debt_allocations: []
} satisfies BackupArchive

export const debtOperation = {
  id: 'operation-1', user_id: 1, kind: 'payment', account_id: 'debt-1', standalone_plan_id: null,
  source_account_id: 'cash-1', source_kind: 'account', amount: 12.34, unplanned_payment: 0,
  unapplied_amount: 0, payment_id: null, source_transaction_id: 'transaction-1',
  reversal_of: null, reversed_by: null, request_key_hash: 'a'.repeat(64), request_hash: 'b'.repeat(64),
  occurred_at: '2026-11-04T00:00:00Z', created_at: '2026-11-04T00:00:00Z'
} satisfies DebtOperation

export const reminder = {
  id: 'reminder-1', user_id: 1, name: '付款提醒', account_id: 'debt-1', loan_type: 'other',
  payment_day: 4, billing_day: null, advance_days: 3, amount: 12.34, principal: 100,
  current_balance: 90, interest_rate: null, total_interest: null, total_paid: 10, interest_paid: 2.34,
  principal_spending_mode: 'on_payment', start_date: null, target_date: null, paid_off_at: null,
  color: '', remark: '', is_enabled: true, last_notified_at: null, evidence: '[]',
  created_at: '2026-11-04T00:00:00Z', updated_at: '2026-11-04T00:00:00Z'
} satisfies Reminder

export const netWorth = {
  contract_version: 1, scope: 'current_confirmed_financial', as_of: '2026-11-04T00:00:00Z',
  account_assets: 12.34, account_liabilities: 0, account_net_assets: 12.34,
  confirmed_receivable: 0, confirmed_payable: 0, confirmed_net_worth: 12.34,
  extended_net_worth: null, coverage: 'pending', pending_count: 1, account_component_count: 1,
  candidates: [{
    source_type: 'reminder', source_id: 'reminder-1', source_revision: 'a'.repeat(64),
    decision_revision: 0, title: '余额未知', side: '', amount: null, deleted: false,
    can_include: false, decision: 'pending', pending_reason: 'unknown_amount'
  }],
  representation_targets: [{
    source_type: 'account', source_id: 'cash-1', title: '现金', side: 'asset',
    amount: 12.34, revision: 'b'.repeat(64)
  }]
} satisfies NetWorthSnapshot

export const aiReport = {
  id: 'report-1', user_id: 1, report_type: 'monthly', period_start: '2026-10-01T00:00:00Z',
  period_end: '2026-10-31T23:59:59Z', status: 'completed', snapshot_json: '{}',
  content_json: '{"summary":"ok"}', provider_id: 'provider-1', provider_name: '测试供应商',
  model: 'test-model', prompt_version: 'test', created_at: '2026-11-04T00:00:00Z',
  updated_at: '2026-11-04T00:00:00Z'
} satisfies AIReport
