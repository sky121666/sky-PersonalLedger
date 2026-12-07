
export const DebtCapabilitiesValue = {
  contract_version: 1,
  multiple_plans: true,
  explicit_allocation: true,
  reversal: true,
  backup_version: '2.5',
  managed_accounts: 'new_accounts_only',
  external_cash_interest: false,
  operation_history: true,
  reminder_spending_policy_version: 1,
} as const;
export type DebtCapabilities = typeof DebtCapabilitiesValue;
