
export interface TransactionImportUploadRequest {
  /** Required for WeChat Pay CSV/XLSX or Alipay CSV. */
  account_id?: string;
  file: Blob | File;
}
