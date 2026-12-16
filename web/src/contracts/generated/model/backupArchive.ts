import type { BackupAccount } from './backupAccount.ts';
import type { BackupAccountLog } from './backupAccountLog.ts';
import type { BackupAIReport } from './backupAIReport.ts';
import type { BackupArchiveVersion } from './backupArchiveVersion.ts';
import type { BackupAttachment } from './backupAttachment.ts';
import type { BackupBudget } from './backupBudget.ts';
import type { BackupBudgetRevision } from './backupBudgetRevision.ts';
import type { BackupCategory } from './backupCategory.ts';
import type { BackupFamilyMember } from './backupFamilyMember.ts';
import type { BackupInventoryBatch } from './backupInventoryBatch.ts';
import type { BackupInventoryCategory } from './backupInventoryCategory.ts';
import type { BackupInventoryItem } from './backupInventoryItem.ts';
import type { BackupInventoryRequest } from './backupInventoryRequest.ts';
import type { BackupLending } from './backupLending.ts';
import type { BackupLendingRecord } from './backupLendingRecord.ts';
import type { BackupNetWorthDecision } from './backupNetWorthDecision.ts';
import type { BackupNotificationLog } from './backupNotificationLog.ts';
import type { BackupNotificationSettings } from './backupNotificationSettings.ts';
import type { BackupRecurringTransaction } from './backupRecurringTransaction.ts';
import type { BackupReminder } from './backupReminder.ts';
import type { BackupRepaymentRequest } from './backupRepaymentRequest.ts';
import type { BackupTag } from './backupTag.ts';
import type { BackupTemplate } from './backupTemplate.ts';
import type { BackupTransaction } from './backupTransaction.ts';
import type { BackupUserProfile } from './backupUserProfile.ts';
import type { DebtAllocation } from './debtAllocation.ts';
import type { DebtOperation } from './debtOperation.ts';
import type { DebtPlan } from './debtPlan.ts';

/**
 * Raw archive produced by current CreateBackup/finalizeBackupImportDedup and custom MarshalJSON, not the business model JSON. Current exports are 2.8..2.11; restore also accepts historical versions through file upload. Version 2.9 preserves creation intents; 2.10 requires spending fields and repayment_request_count; 2.11 additionally requires explicit budget_revisions/net_worth_decisions arrays. Inventory is optional as a complete five-field group; absence must not clear existing target inventory. This schema is a transport description, not the backend restore validator.
 */
export interface BackupArchive {
  version: BackupArchiveVersion;
  exported_at: string;
  source_user_id?: number;
  user_profile?: BackupUserProfile;
  /** @nullable */
  accounts: BackupAccount[] | null;
  /** @nullable */
  categories: BackupCategory[] | null;
  /** @nullable */
  transactions: BackupTransaction[] | null;
  /** @nullable */
  budgets: BackupBudget[] | null;
  /** @nullable */
  reminders: BackupReminder[] | null;
  /** @nullable */
  lendings: BackupLending[] | null;
  recurring_transactions?: BackupRecurringTransaction[];
  /** @nullable */
  lending_records: BackupLendingRecord[] | null;
  /** @nullable */
  templates: BackupTemplate[] | null;
  /** @nullable */
  tags: BackupTag[] | null;
  /** @nullable */
  family_members: BackupFamilyMember[] | null;
  /** @nullable */
  ai_reports: BackupAIReport[] | null;
  /** @nullable */
  account_logs: BackupAccountLog[] | null;
  /** @nullable */
  notification_logs: BackupNotificationLog[] | null;
  notification_settings?: BackupNotificationSettings;
  /** @nullable */
  attachments: BackupAttachment[] | null;
  debt_plans: DebtPlan[];
  debt_operations: DebtOperation[];
  debt_allocations: DebtAllocation[];
  repayment_requests?: BackupRepaymentRequest[];
  /** @minimum 0 */
  repayment_request_count?: number;
  inventory_categories?: BackupInventoryCategory[];
  inventory_items?: BackupInventoryItem[];
  inventory_batches?: BackupInventoryBatch[];
  inventory_requests?: BackupInventoryRequest[];
  inventory_initialized?: boolean;
  budget_revisions?: BackupBudgetRevision[];
  net_worth_decisions?: BackupNetWorthDecision[];
}
