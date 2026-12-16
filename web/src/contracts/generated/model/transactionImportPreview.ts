import type { TransactionImportPreviewFormat } from './transactionImportPreviewFormat.ts';
import type { TransactionImportPreviewStatus } from './transactionImportPreviewStatus.ts';
import type { TransactionImportRow } from './transactionImportRow.ts';

export interface TransactionImportPreview {
  id: string;
  filename: string;
  format: TransactionImportPreviewFormat;
  status: TransactionImportPreviewStatus;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  duplicate_rows: number;
  created_rows: number;
  linked_rows?: number;
  skipped_rows?: number;
  rolled_back_rows: number;
  rows: TransactionImportRow[];
  rows_truncated: boolean;
  created_at: string;
  expires_at: string;
  committed_at?: string;
  rolled_back_at?: string;
}
