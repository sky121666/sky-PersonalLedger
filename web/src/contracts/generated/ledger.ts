import type {
  AIProviderListResponse,
  AIProviderPresetsResponse,
  AIProviderResponse,
  AIReportListResponse,
  AIReportResponse,
  AIReportScheduleResponse,
  AIReportScheduleRunResponse,
  AccountAdjustmentRequest,
  AccountAdjustmentResponse,
  AccountListResponse,
  AccountLogListResponse,
  AccountResponse,
  ApiTokenListResponse,
  ApplySetupDatabaseHeaders,
  ApplyTemplateRequest,
  ArchiveAccountRequest,
  AssetTrendResponse,
  AuthResponse,
  AuthStatusResponse,
  AutoBackupSettingsResponse,
  AvatarUploadRequest,
  BackupArchive,
  BackupFileListResponse,
  BackupUploadRequest,
  BatchDeleteTransactionsRequest,
  BatchUpdateTransactionsRequest,
  BudgetListResponse,
  BudgetRecordResponse,
  BudgetRevisionResponse,
  BudgetSummaryResponse,
  CategoryListResponse,
  CategoryResponse,
  CategoryStatisticsResponse,
  ChangePasswordRequest,
  CreateAccountRequest,
  CreateApiTokenRequest,
  CreateCategoryRequest,
  CreateDebtPlanRequest,
  CreateFamilyMemberRequest,
  CreateInventoryBatchRequest,
  CreateInventoryCategoryRequest,
  CreateInventoryItemRequest,
  CreateLendingRequest,
  CreateRecurringRequest,
  CreateReminderRequest,
  CreateTemplateRequest,
  CreateTransactionRequest,
  CreatedApiTokenResponse,
  DatabaseTestResponse,
  DebtAllocateRequest,
  DebtCapabilitiesResponse,
  DebtInterestRequest,
  DebtOperationDetailsResponse,
  DebtOperationListResponse,
  DebtOperationResponse,
  DebtPaymentRequest,
  DebtPlanListResponse,
  DebtPlanResponse,
  DebtReverseRequest,
  DeleteCategoryResponse,
  DeleteFileParams,
  DeleteInventoryCategoryRequest,
  DeleteTransactionRequest,
  DownloadFileParams,
  EmptyResponse,
  EntryPathResponse,
  ExportTransactionsCsvParams,
  ExportYearsResponse,
  FamilyMemberListResponse,
  FamilyMemberResponse,
  FamilyReportPassResponse,
  FamilyReportRevocationResponse,
  FamilyStatisticsResponse,
  FamilySummaryResponse,
  GenerateAIReportRequest,
  GenerateEntryPathParams,
  GeneratedEntryPathResponse,
  GetAssetTrendParams,
  GetCategoryStatisticsParams,
  GetFamilyStatisticsParams,
  GetFamilySummaryParams,
  GetImportReconciliationParams,
  GetStatisticsOverviewParams,
  GetStatisticsTrendParams,
  GetYearlyReportParams,
  HealthResponse,
  ImportListResponse,
  ImportPreviewResponse,
  InitializeAuthHeaders,
  InitializeAuthRequest,
  InitializeInventoryBody,
  InventoryCategoryResponse,
  InventoryItemResponse,
  InventoryRecognizeResponse,
  InventoryResponse,
  IssueFamilyReportPassRequest,
  LendingListResponse,
  LendingRecordsResponse,
  LendingResponse,
  LendingSummaryResponse,
  ListAccountLogsByAccountParams,
  ListAccountLogsParams,
  ListAccountsParams,
  ListBudgetsParams,
  ListCategoriesParams,
  ListDebtOperationsParams,
  ListDebtPlansParams,
  ListLendingsParams,
  ListRemindersParams,
  ListTransactionImportsParams,
  ListTransactionsParams,
  ListUploadedFilesParams,
  LoginHeaders,
  LoginRequest,
  LogoutHeaders,
  MerchantPreferenceRequest,
  MerchantPreferenceResponse,
  MessageResponse,
  NetWorthDecisionRequest,
  NetWorthResponse,
  NotificationSettingsResponse,
  NotificationTestResponse,
  PatchLendingRequest,
  PatchReminderRequest,
  ProfileResponse,
  QuickEntryCandidateResponse,
  QuickEntryProbeRequest,
  QuickEntryProbeResponse,
  QuickEntryRecognitionRequest,
  ReadSharedFamilyReportRequest,
  RecentImportResponse,
  RecognizeInventoryRequest,
  RecordLendingRepaymentRequest,
  RecordReminderPaymentRequest,
  RecurringActionRequest,
  RecurringRuleResponse,
  RecurringScheduleResponse,
  RefreshAuthHeaders,
  RefreshAuthRequest,
  ReminderDebtSummaryResponse,
  ReminderListResponse,
  ReminderResponse,
  RestoreBackupHeaders,
  RestoreResponse,
  RestoreStatusResponse,
  SaveAIProviderRequest,
  SaveTagRequest,
  SetBudgetRequest,
  SetBudgetRevisionRequest,
  SetEntryPathRequest,
  SetupAppliedResponse,
  SetupStatusResponse,
  SharedFamilyReportResponse,
  SortAccountsRequest,
  StatisticsOverviewResponse,
  StatisticsTrendResponse,
  TagListResponse,
  TagResponse,
  TemplateListResponse,
  TemplateResponse,
  TestDatabaseRequest,
  TestDingtalkNotificationRequest,
  TestEmailNotificationRequest,
  TestSetupDatabaseHeaders,
  TestWebhookNotificationRequest,
  TestWecomNotificationRequest,
  TransactionBatchUpdateResponse,
  TransactionDetailResponse,
  TransactionImportReconciliationRequest,
  TransactionImportReconciliationResponse,
  TransactionImportUploadRequest,
  TransactionListResponse,
  TransactionResponse,
  UpdateAIReportScheduleRequest,
  UpdateAccountRequest,
  UpdateAutoBackupSettingsRequest,
  UpdateCategoryRequest,
  UpdateFamilyMemberRequest,
  UpdateHomePresetRequest,
  UpdateInventoryBatchRequest,
  UpdateInventoryCategoryRequest,
  UpdateInventoryItemRequest,
  UpdateNotificationSettingsRequest,
  UpdateProfileRequest,
  UpdateTransactionAttachmentsRequest,
  UpdateTransactionRequest,
  UploadFileRequest,
  UploadListResponse,
  UploadResponse,
  VerifiedApiTokenResponse,
  YearlyReportResponse
} from './model';

import { generatedRequest } from '@/platform/http/generatedRequest';


type SecondParameter<T extends (...args: never) => unknown> = Parameters<T>[1];


  /**
 * Requires the current balance. Records the adjustment in account history without changing income or expense statistics.
 */
export const adjustAccountBalance = (
    id: string,
    accountAdjustmentRequest: AccountAdjustmentRequest,
 options?: SecondParameter<typeof generatedRequest<AccountAdjustmentResponse>>,) => {
      return generatedRequest<AccountAdjustmentResponse>(
      {url: `/accounts/${encodeURIComponent(String(id))}/adjustments`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: accountAdjustmentRequest
    },
      options);
    }

export const listAccounts = (
    params?: ListAccountsParams,
 options?: SecondParameter<typeof generatedRequest<AccountListResponse>>,) => {
      return generatedRequest<AccountListResponse>(
      {url: `/accounts`, method: 'GET',
        params
    },
      options);
    }

export const createAccount = (
    createAccountRequest: CreateAccountRequest,
 options?: SecondParameter<typeof generatedRequest<AccountResponse>>,) => {
      return generatedRequest<AccountResponse>(
      {url: `/accounts`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: createAccountRequest
    },
      options);
    }

export const getAccount = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<AccountResponse>>,) => {
      return generatedRequest<AccountResponse>(
      {url: `/accounts/${encodeURIComponent(String(id))}`, method: 'GET'
    },
      options);
    }

/**
 * Compatibility alias of PATCH. Both methods use field presence and explicit null semantics.
 */
export const replaceAccountMetadata = (
    id: string,
    updateAccountRequest: UpdateAccountRequest,
 options?: SecondParameter<typeof generatedRequest<AccountResponse>>,) => {
      return generatedRequest<AccountResponse>(
      {url: `/accounts/${encodeURIComponent(String(id))}`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: updateAccountRequest
    },
      options);
    }

export const updateAccount = (
    id: string,
    updateAccountRequest: UpdateAccountRequest,
 options?: SecondParameter<typeof generatedRequest<AccountResponse>>,) => {
      return generatedRequest<AccountResponse>(
      {url: `/accounts/${encodeURIComponent(String(id))}`, method: 'PATCH',
      headers: {'Content-Type': 'application/json', },
      data: updateAccountRequest
    },
      options);
    }

export const deleteAccount = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/accounts/${encodeURIComponent(String(id))}`, method: 'DELETE'
    },
      options);
    }

export const archiveAccount = (
    id: string,
    archiveAccountRequest: ArchiveAccountRequest,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/accounts/${encodeURIComponent(String(id))}/archive`, method: 'PATCH',
      headers: {'Content-Type': 'application/json', },
      data: archiveAccountRequest
    },
      options);
    }

export const sortAccounts = (
    sortAccountsRequest: SortAccountsRequest,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/accounts/sort`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: sortAccountsRequest
    },
      options);
    }

export const listCategories = (
    params?: ListCategoriesParams,
 options?: SecondParameter<typeof generatedRequest<CategoryListResponse>>,) => {
      return generatedRequest<CategoryListResponse>(
      {url: `/categories`, method: 'GET',
        params
    },
      options);
    }

export const createCategory = (
    createCategoryRequest: CreateCategoryRequest,
 options?: SecondParameter<typeof generatedRequest<CategoryResponse>>,) => {
      return generatedRequest<CategoryResponse>(
      {url: `/categories`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: createCategoryRequest
    },
      options);
    }

export const getCategory = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<CategoryResponse>>,) => {
      return generatedRequest<CategoryResponse>(
      {url: `/categories/${encodeURIComponent(String(id))}`, method: 'GET'
    },
      options);
    }

export const updateCategory = (
    id: string,
    updateCategoryRequest: UpdateCategoryRequest,
 options?: SecondParameter<typeof generatedRequest<CategoryResponse>>,) => {
      return generatedRequest<CategoryResponse>(
      {url: `/categories/${encodeURIComponent(String(id))}`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: updateCategoryRequest
    },
      options);
    }

export const deleteCategory = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<DeleteCategoryResponse>>,) => {
      return generatedRequest<DeleteCategoryResponse>(
      {url: `/categories/${encodeURIComponent(String(id))}`, method: 'DELETE'
    },
      options);
    }

export const listTags = (

 options?: SecondParameter<typeof generatedRequest<TagListResponse>>,) => {
      return generatedRequest<TagListResponse>(
      {url: `/tags`, method: 'GET'
    },
      options);
    }

export const createTag = (
    saveTagRequest: SaveTagRequest,
 options?: SecondParameter<typeof generatedRequest<TagResponse>>,) => {
      return generatedRequest<TagResponse>(
      {url: `/tags`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: saveTagRequest
    },
      options);
    }

export const getTag = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<TagResponse>>,) => {
      return generatedRequest<TagResponse>(
      {url: `/tags/${encodeURIComponent(String(id))}`, method: 'GET'
    },
      options);
    }

export const updateTag = (
    id: string,
    saveTagRequest: SaveTagRequest,
 options?: SecondParameter<typeof generatedRequest<TagResponse>>,) => {
      return generatedRequest<TagResponse>(
      {url: `/tags/${encodeURIComponent(String(id))}`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: saveTagRequest
    },
      options);
    }

export const deleteTag = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/tags/${encodeURIComponent(String(id))}`, method: 'DELETE'
    },
      options);
    }

/**
 * Each scalar filter may occur only once. Statistics scope requires income or expense and rejects include_system=true. with_summary requires statistics scope.
 */
export const listTransactions = (
    params?: ListTransactionsParams,
 options?: SecondParameter<typeof generatedRequest<TransactionListResponse>>,) => {
      return generatedRequest<TransactionListResponse>(
      {url: `/transactions`, method: 'GET',
        params
    },
      options);
    }

export const createTransaction = (
    createTransactionRequest: CreateTransactionRequest,
 options?: SecondParameter<typeof generatedRequest<TransactionDetailResponse>>,) => {
      return generatedRequest<TransactionDetailResponse>(
      {url: `/transactions`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: createTransactionRequest
    },
      options);
    }

export const getTransaction = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<TransactionDetailResponse>>,) => {
      return generatedRequest<TransactionDetailResponse>(
      {url: `/transactions/${encodeURIComponent(String(id))}`, method: 'GET'
    },
      options);
    }

export const updateTransaction = (
    id: string,
    updateTransactionRequest: UpdateTransactionRequest,
 options?: SecondParameter<typeof generatedRequest<TransactionDetailResponse>>,) => {
      return generatedRequest<TransactionDetailResponse>(
      {url: `/transactions/${encodeURIComponent(String(id))}`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: updateTransactionRequest
    },
      options);
    }

/**
 * The JSON DELETE body is required for optimistic confirmation. Read edit_version from the detail response before sending expected_revision.
 */
export const deleteTransaction = (
    id: string,
    deleteTransactionRequest: DeleteTransactionRequest,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/transactions/${encodeURIComponent(String(id))}`, method: 'DELETE',
      headers: {'Content-Type': 'application/json', },
      data: deleteTransactionRequest
    },
      options);
    }

export const updateTransactionAttachments = (
    id: string,
    updateTransactionAttachmentsRequest: UpdateTransactionAttachmentsRequest,
 options?: SecondParameter<typeof generatedRequest<TransactionDetailResponse>>,) => {
      return generatedRequest<TransactionDetailResponse>(
      {url: `/transactions/${encodeURIComponent(String(id))}/attachments`, method: 'PATCH',
      headers: {'Content-Type': 'application/json', },
      data: updateTransactionAttachmentsRequest
    },
      options);
    }

/**
 * Atomically replace exactly one of category, account or tags for ordinary income and expense rows. Empty tags clears the list.
 */
export const batchUpdateTransactions = (
    batchUpdateTransactionsRequest: BatchUpdateTransactionsRequest,
 options?: SecondParameter<typeof generatedRequest<TransactionBatchUpdateResponse>>,) => {
      return generatedRequest<TransactionBatchUpdateResponse>(
      {url: `/transactions/batch-update`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: batchUpdateTransactionsRequest
    },
      options);
    }

/**
 * expected_revisions must contain exactly the selected transaction IDs. Any mismatch or stale revision rejects the whole batch.
 */
export const batchDeleteTransactions = (
    batchDeleteTransactionsRequest: BatchDeleteTransactionsRequest,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/transactions/batch-delete`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: batchDeleteTransactionsRequest
    },
      options);
    }

export const listRecurring = (

 options?: SecondParameter<typeof generatedRequest<RecurringScheduleResponse>>,) => {
      return generatedRequest<RecurringScheduleResponse>(
      {url: `/recurring`, method: 'GET'
    },
      options);
    }

export const createRecurring = (
    createRecurringRequest: CreateRecurringRequest,
 options?: SecondParameter<typeof generatedRequest<RecurringRuleResponse>>,) => {
      return generatedRequest<RecurringRuleResponse>(
      {url: `/recurring`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: createRecurringRequest
    },
      options);
    }

/**
 * Confirm or skip the earliest due occurrence, pause or resume. The revision protects against double confirmation.
 */
export const actRecurring = (
    id: string,
    recurringActionRequest: RecurringActionRequest,
 options?: SecondParameter<typeof generatedRequest<RecurringRuleResponse>>,) => {
      return generatedRequest<RecurringRuleResponse>(
      {url: `/recurring/${encodeURIComponent(String(id))}/act`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: recurringActionRequest
    },
      options);
    }

export const listTemplates = (

 options?: SecondParameter<typeof generatedRequest<TemplateListResponse>>,) => {
      return generatedRequest<TemplateListResponse>(
      {url: `/templates`, method: 'GET'
    },
      options);
    }

export const createTemplate = (
    createTemplateRequest: CreateTemplateRequest,
 options?: SecondParameter<typeof generatedRequest<TemplateResponse>>,) => {
      return generatedRequest<TemplateResponse>(
      {url: `/templates`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: createTemplateRequest
    },
      options);
    }

export const deleteTemplate = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/templates/${encodeURIComponent(String(id))}`, method: 'DELETE'
    },
      options);
    }

export const applyTemplate = (
    id: string,
    applyTemplateRequest: ApplyTemplateRequest,
 options?: SecondParameter<typeof generatedRequest<TransactionResponse>>,) => {
      return generatedRequest<TransactionResponse>(
      {url: `/templates/${encodeURIComponent(String(id))}/apply`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: applyTemplateRequest
    },
      options);
    }

export const listBudgets = (
    params?: ListBudgetsParams,
 options?: SecondParameter<typeof generatedRequest<BudgetListResponse>>,) => {
      return generatedRequest<BudgetListResponse>(
      {url: `/budgets`, method: 'GET',
        params
    },
      options);
    }

export const getBudgetSummary = (

 options?: SecondParameter<typeof generatedRequest<BudgetSummaryResponse>>,) => {
      return generatedRequest<BudgetSummaryResponse>(
      {url: `/budgets/summary`, method: 'GET'
    },
      options);
    }

export const setBudgetRevision = (
    setBudgetRevisionRequest: SetBudgetRevisionRequest,
 options?: SecondParameter<typeof generatedRequest<BudgetRevisionResponse>>,) => {
      return generatedRequest<BudgetRevisionResponse>(
      {url: `/budgets/revisions`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: setBudgetRevisionRequest
    },
      options);
    }

/**
 * Legacy allowance endpoint; a scope with recorded revisions rejects writes with 40917.
 */
export const setTotalBudget = (
    setBudgetRequest: SetBudgetRequest,
 options?: SecondParameter<typeof generatedRequest<BudgetRecordResponse>>,) => {
      return generatedRequest<BudgetRecordResponse>(
      {url: `/budgets/total`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: setBudgetRequest
    },
      options);
    }

/**
 * Legacy endpoint. A missing/null category_id delegates to the total allowance. Recorded revisions reject writes with 40917.
 */
export const setCategoryBudget = (
    setBudgetRequest: SetBudgetRequest,
 options?: SecondParameter<typeof generatedRequest<BudgetRecordResponse>>,) => {
      return generatedRequest<BudgetRecordResponse>(
      {url: `/budgets/category`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: setBudgetRequest
    },
      options);
    }

export const deleteBudget = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/budgets/${encodeURIComponent(String(id))}`, method: 'DELETE'
    },
      options);
    }

export const listFamilyMembers = (

 options?: SecondParameter<typeof generatedRequest<FamilyMemberListResponse>>,) => {
      return generatedRequest<FamilyMemberListResponse>(
      {url: `/family/members`, method: 'GET'
    },
      options);
    }

/**
 * Create accepts name, relationship, avatar and color. Default/enabled/order fields belong to the update contract.
 */
export const createFamilyMember = (
    createFamilyMemberRequest: CreateFamilyMemberRequest,
 options?: SecondParameter<typeof generatedRequest<FamilyMemberResponse>>,) => {
      return generatedRequest<FamilyMemberResponse>(
      {url: `/family/members`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: createFamilyMemberRequest
    },
      options);
    }

export const updateFamilyMember = (
    id: string,
    updateFamilyMemberRequest: UpdateFamilyMemberRequest,
 options?: SecondParameter<typeof generatedRequest<FamilyMemberResponse>>,) => {
      return generatedRequest<FamilyMemberResponse>(
      {url: `/family/members/${encodeURIComponent(String(id))}`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: updateFamilyMemberRequest
    },
      options);
    }

/**
 * The existing backend disables a referenced member rather than rewriting transaction history.
 */
export const deleteFamilyMember = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/family/members/${encodeURIComponent(String(id))}`, method: 'DELETE'
    },
      options);
    }

/**
 * Owner JWT required. Replaces a previous pass for this member. A single-use pass is valid for ten minutes, only on this instance.
 */
export const issueFamilyReportPass = (
    id: string,
    issueFamilyReportPassRequest: IssueFamilyReportPassRequest,
 options?: SecondParameter<typeof generatedRequest<FamilyReportPassResponse>>,) => {
      return generatedRequest<FamilyReportPassResponse>(
      {url: `/family/members/${encodeURIComponent(String(id))}/report-pass`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: issueFamilyReportPassRequest
    },
      options);
    }

/**
 * Revoke the current one-time report pass for this member. Requires the owner JWT.
 */
export const revokeFamilyReportPass = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<FamilyReportRevocationResponse>>,) => {
      return generatedRequest<FamilyReportRevocationResponse>(
      {url: `/family/members/${encodeURIComponent(String(id))}/report-pass`, method: 'DELETE'
    },
      options);
    }

/**
 * Consumes the pass. Returns only the authorized member’s expense summary for one month. Never creates a login session.
 */
export const readSharedFamilyReport = (
    readSharedFamilyReportRequest: ReadSharedFamilyReportRequest,
 options?: SecondParameter<typeof generatedRequest<SharedFamilyReportResponse>>,) => {
      return generatedRequest<SharedFamilyReportResponse>(
      {url: `/family/shared-report`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: readSharedFamilyReportRequest
    },
      options);
    }

export const getFamilySummary = (
    params?: GetFamilySummaryParams,
 options?: SecondParameter<typeof generatedRequest<FamilySummaryResponse>>,) => {
      return generatedRequest<FamilySummaryResponse>(
      {url: `/family/summary`, method: 'GET',
        params
    },
      options);
    }

export const getFamilyStatistics = (
    params?: GetFamilyStatisticsParams,
 options?: SecondParameter<typeof generatedRequest<FamilyStatisticsResponse>>,) => {
      return generatedRequest<FamilyStatisticsResponse>(
      {url: `/family/statistics`, method: 'GET',
        params
    },
      options);
    }

/**
 * Persist the operation ID before submission and query its outcome after ambiguous failure. Non-2xx responses may still report committed_pending or completed; they do not authorize a blind retry.
 */
export const restoreBackup = (
    backupUploadRequest: BackupUploadRequest,
    headers?: RestoreBackupHeaders,
 options?: SecondParameter<typeof generatedRequest<RestoreResponse>>,) => {const formData = new FormData();
formData.append(`file`, backupUploadRequest.file);

      return generatedRequest<RestoreResponse>(
      {url: `/restore`, method: 'POST',
      headers: {'Content-Type': 'multipart/form-data', ...headers},
       data: formData
    },
      options);
    }

export const getRestoreStatus = (
    operationID: string,
 options?: SecondParameter<typeof generatedRequest<RestoreStatusResponse>>,) => {
      return generatedRequest<RestoreStatusResponse>(
      {url: `/restore/${encodeURIComponent(String(operationID))}`, method: 'GET'
    },
      options);
    }

/**
 * Reserve an unknown restore ID so a delayed upload cannot commit. Return any existing outcome without rolling it back.
 */
export const cancelRestoreOperation = (
    operationID: string,
 options?: SecondParameter<typeof generatedRequest<RestoreStatusResponse>>,) => {
      return generatedRequest<RestoreStatusResponse>(
      {url: `/restore/${encodeURIComponent(String(operationID))}/cancel`, method: 'POST'
    },
      options);
    }

export const uploadFile = (
    uploadFileRequest: UploadFileRequest,
 options?: SecondParameter<typeof generatedRequest<UploadResponse>>,) => {const formData = new FormData();
formData.append(`file`, uploadFileRequest.file);
formData.append(`category`, uploadFileRequest.category);
formData.append(`ref_id`, uploadFileRequest.ref_id);

      return generatedRequest<UploadResponse>(
      {url: `/upload`, method: 'POST',
      headers: {'Content-Type': 'multipart/form-data', },
       data: formData
    },
      options);
    }

export const deleteFile = (
    params: DeleteFileParams,
 options?: SecondParameter<typeof generatedRequest<MessageResponse>>,) => {
      return generatedRequest<MessageResponse>(
      {url: `/upload`, method: 'DELETE',
        params
    },
      options);
    }

export const uploadAvatar = (
    avatarUploadRequest: AvatarUploadRequest,
 options?: SecondParameter<typeof generatedRequest<UploadResponse>>,) => {const formData = new FormData();
formData.append(`file`, avatarUploadRequest.file);

      return generatedRequest<UploadResponse>(
      {url: `/upload/avatar`, method: 'POST',
      headers: {'Content-Type': 'multipart/form-data', },
       data: formData
    },
      options);
    }

export const listUploadedFiles = (
    params: ListUploadedFilesParams,
 options?: SecondParameter<typeof generatedRequest<UploadListResponse>>,) => {
      return generatedRequest<UploadListResponse>(
      {url: `/upload/list`, method: 'GET',
        params
    },
      options);
    }

export const downloadFile = (
    params: DownloadFileParams,
 options?: SecondParameter<typeof generatedRequest<Blob>>,) => {
      return generatedRequest<Blob>(
      {url: `/upload/download`, method: 'GET',
        params,
        responseType: 'blob'
    },
      options);
    }

export const getInventory = (

 options?: SecondParameter<typeof generatedRequest<InventoryResponse>>,) => {
      return generatedRequest<InventoryResponse>(
      {url: `/inventory`, method: 'GET'
    },
      options);
    }

export const initializeInventory = (
    initializeInventoryBody: InitializeInventoryBody,
 options?: SecondParameter<typeof generatedRequest<InventoryResponse>>,) => {
      return generatedRequest<InventoryResponse>(
      {url: `/inventory/initialize`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: initializeInventoryBody
    },
      options);
    }

export const createInventoryItem = (
    createInventoryItemRequest: CreateInventoryItemRequest,
 options?: SecondParameter<typeof generatedRequest<InventoryItemResponse>>,) => {
      return generatedRequest<InventoryItemResponse>(
      {url: `/inventory/items`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: createInventoryItemRequest
    },
      options);
    }

export const updateInventoryItem = (
    id: string,
    updateInventoryItemRequest: UpdateInventoryItemRequest,
 options?: SecondParameter<typeof generatedRequest<InventoryItemResponse>>,) => {
      return generatedRequest<InventoryItemResponse>(
      {url: `/inventory/items/${encodeURIComponent(String(id))}`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: updateInventoryItemRequest
    },
      options);
    }

export const createInventoryBatch = (
    id: string,
    createInventoryBatchRequest: CreateInventoryBatchRequest,
 options?: SecondParameter<typeof generatedRequest<InventoryItemResponse>>,) => {
      return generatedRequest<InventoryItemResponse>(
      {url: `/inventory/items/${encodeURIComponent(String(id))}/batches`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: createInventoryBatchRequest
    },
      options);
    }

export const updateInventoryBatch = (
    id: string,
    batchID: string,
    updateInventoryBatchRequest: UpdateInventoryBatchRequest,
 options?: SecondParameter<typeof generatedRequest<InventoryItemResponse>>,) => {
      return generatedRequest<InventoryItemResponse>(
      {url: `/inventory/items/${encodeURIComponent(String(id))}/batches/${encodeURIComponent(String(batchID))}`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: updateInventoryBatchRequest
    },
      options);
    }

export const createInventoryCategory = (
    createInventoryCategoryRequest: CreateInventoryCategoryRequest,
 options?: SecondParameter<typeof generatedRequest<InventoryCategoryResponse>>,) => {
      return generatedRequest<InventoryCategoryResponse>(
      {url: `/inventory/categories`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: createInventoryCategoryRequest
    },
      options);
    }

export const updateInventoryCategory = (
    id: string,
    updateInventoryCategoryRequest: UpdateInventoryCategoryRequest,
 options?: SecondParameter<typeof generatedRequest<InventoryCategoryResponse>>,) => {
      return generatedRequest<InventoryCategoryResponse>(
      {url: `/inventory/categories/${encodeURIComponent(String(id))}`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: updateInventoryCategoryRequest
    },
      options);
    }

export const deleteInventoryCategory = (
    id: string,
    deleteInventoryCategoryRequest: DeleteInventoryCategoryRequest,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/inventory/categories/${encodeURIComponent(String(id))}`, method: 'DELETE',
      headers: {'Content-Type': 'application/json', },
      data: deleteInventoryCategoryRequest
    },
      options);
    }

export const listTransactionImports = (
    params?: ListTransactionImportsParams,
 options?: SecondParameter<typeof generatedRequest<ImportListResponse>>,) => {
      return generatedRequest<ImportListResponse>(
      {url: `/imports/transactions`, method: 'GET',
        params
    },
      options);
    }

export const previewTransactionImport = (
    transactionImportUploadRequest: TransactionImportUploadRequest,
 options?: SecondParameter<typeof generatedRequest<ImportPreviewResponse>>,) => {const formData = new FormData();
if(transactionImportUploadRequest.account_id !== undefined) {
 formData.append(`account_id`, transactionImportUploadRequest.account_id);
 }
formData.append(`file`, transactionImportUploadRequest.file);

      return generatedRequest<ImportPreviewResponse>(
      {url: `/imports/transactions/preview`, method: 'POST',
      headers: {'Content-Type': 'multipart/form-data', },
       data: formData
    },
      options);
    }

export const getRecentTransactionImport = (

 options?: SecondParameter<typeof generatedRequest<RecentImportResponse>>,) => {
      return generatedRequest<RecentImportResponse>(
      {url: `/imports/transactions/recent`, method: 'GET'
    },
      options);
    }

export const getTransactionImport = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<ImportPreviewResponse>>,) => {
      return generatedRequest<ImportPreviewResponse>(
      {url: `/imports/transactions/${encodeURIComponent(String(id))}`, method: 'GET'
    },
      options);
    }

export const validateTransactionImport = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<ImportPreviewResponse>>,) => {
      return generatedRequest<ImportPreviewResponse>(
      {url: `/imports/transactions/${encodeURIComponent(String(id))}/validate`, method: 'POST'
    },
      options);
    }

/**
 * Review possible overlaps in a WeChat Pay or Alipay preview. The revision covers all rows and candidates across pages.
 */
export const getImportReconciliation = (
    id: string,
    params?: GetImportReconciliationParams,
 options?: SecondParameter<typeof generatedRequest<TransactionImportReconciliationResponse>>,) => {
      return generatedRequest<TransactionImportReconciliationResponse>(
      {url: `/imports/transactions/${encodeURIComponent(String(id))}/reconciliation`, method: 'GET',
        params
    },
      options);
    }

/**
 * Resolve all ambiguous rows and commit the reviewed batch atomically. Linking an original transaction changes no balance.
 */
export const commitImportReconciliation = (
    id: string,
    transactionImportReconciliationRequest: TransactionImportReconciliationRequest,
 options?: SecondParameter<typeof generatedRequest<ImportPreviewResponse>>,) => {
      return generatedRequest<ImportPreviewResponse>(
      {url: `/imports/transactions/${encodeURIComponent(String(id))}/reconciliation`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: transactionImportReconciliationRequest
    },
      options);
    }

export const commitTransactionImport = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<ImportPreviewResponse>>,) => {
      return generatedRequest<ImportPreviewResponse>(
      {url: `/imports/transactions/${encodeURIComponent(String(id))}/commit`, method: 'POST'
    },
      options);
    }

export const rollbackTransactionImport = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<ImportPreviewResponse>>,) => {
      return generatedRequest<ImportPreviewResponse>(
      {url: `/imports/transactions/${encodeURIComponent(String(id))}/rollback`, method: 'POST'
    },
      options);
    }

export const exportTransactionsCsv = (
    params?: ExportTransactionsCsvParams,
 options?: SecondParameter<typeof generatedRequest<Blob>>,) => {
      return generatedRequest<Blob>(
      {url: `/export/transactions/csv`, method: 'GET',
        params,
        responseType: 'blob'
    },
      options);
    }

/**
 * Calendar-year consumption statistics in server local time, not a cash-flow or net-worth report. Excludes system/debt_principal sources and lending-linked transactions. Version-one reminder expenses contribute spending_amount, otherwise amount. Always twelve named months, average_income/expense divide by twelve, daily_avg_expense divides by active days. Empty top-category results are arrays. No report is persisted and no AI provider is called.
 */
export const getYearlyReport = (
    params?: GetYearlyReportParams,
 options?: SecondParameter<typeof generatedRequest<YearlyReportResponse>>,) => {
      return generatedRequest<YearlyReportResponse>(
      {url: `/export/report/yearly`, method: 'GET',
        params
    },
      options);
    }

export const getExportYears = (

 options?: SecondParameter<typeof generatedRequest<ExportYearsResponse>>,) => {
      return generatedRequest<ExportYearsResponse>(
      {url: `/export/years`, method: 'GET'
    },
      options);
    }

export const getAutoBackupSettings = (

 options?: SecondParameter<typeof generatedRequest<AutoBackupSettingsResponse>>,) => {
      return generatedRequest<AutoBackupSettingsResponse>(
      {url: `/backup/auto/settings`, method: 'GET'
    },
      options);
    }

export const updateAutoBackupSettings = (
    updateAutoBackupSettingsRequest: UpdateAutoBackupSettingsRequest,
 options?: SecondParameter<typeof generatedRequest<AutoBackupSettingsResponse>>,) => {
      return generatedRequest<AutoBackupSettingsResponse>(
      {url: `/backup/auto/settings`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: updateAutoBackupSettingsRequest
    },
      options);
    }

export const triggerAutoBackup = (

 options?: SecondParameter<typeof generatedRequest<MessageResponse>>,) => {
      return generatedRequest<MessageResponse>(
      {url: `/backup/auto/trigger`, method: 'POST'
    },
      options);
    }

export const listAutoBackups = (

 options?: SecondParameter<typeof generatedRequest<BackupFileListResponse>>,) => {
      return generatedRequest<BackupFileListResponse>(
      {url: `/backup/auto/list`, method: 'GET'
    },
      options);
    }

/**
 * Operational readiness probe, not called by the Web UI. Checks database schema compatibility and storage directories. Storage checks can create, sync and remove temporary readiness files and are cached for five seconds. This schema does not authorize executing the probe during contract verification.
 */
export const getHealth = (

 options?: SecondParameter<typeof generatedRequest<HealthResponse>>,) => {
      return generatedRequest<HealthResponse>(
      {url: `/health`, method: 'GET'
    },
      options);
    }

export const getAuthStatus = (

 options?: SecondParameter<typeof generatedRequest<AuthStatusResponse>>,) => {
      return generatedRequest<AuthStatusResponse>(
      {url: `/auth/status`, method: 'GET'
    },
      options);
    }

/**
 * Creates the first user. Setup access requires X-Setup-Token when configured, otherwise a direct loopback connection. Cookie mode issues a refresh HttpOnly cookie and readable CSRF cookie, both SameSite=Strict; Secure in release mode. Native mode retains refresh_token in JSON.
 */
export const initializeAuth = (
    initializeAuthRequest: InitializeAuthRequest,
    headers?: InitializeAuthHeaders,
 options?: SecondParameter<typeof generatedRequest<AuthResponse>>,) => {
      return generatedRequest<AuthResponse>(
      {url: `/auth/init`, method: 'POST',
      headers: {'Content-Type': 'application/json', ...headers},
      data: initializeAuthRequest
    },
      options);
    }

/**
 * Cookie mode sets ledger_refresh_token at /api/v1/auth (HttpOnly) and ledger_csrf_token at /, omits refresh_token from JSON, and uses SameSite=Strict. Secure depends on release mode. Access token is always returned. Login is rate limited; 429 carries locked_until and retry_after.
 */
export const login = (
    loginRequest: LoginRequest,
    headers?: LoginHeaders,
 options?: SecondParameter<typeof generatedRequest<AuthResponse>>,) => {
      return generatedRequest<AuthResponse>(
      {url: `/auth/login`, method: 'POST',
      headers: {'Content-Type': 'application/json', ...headers},
      data: loginRequest
    },
      options);
    }

/**
 * Cookie mode requires same-origin Origin, refresh cookie and matching readable ledger_csrf_token/X-CSRF-Token. It accepts an empty JSON body; browser controls Cookie/Origin. Native mode requires a nonempty refresh_token in JSON. Rotates the session on success; a failed delayed refresh does not delete cookies.
 */
export const refreshAuth = (
    refreshAuthRequest?: RefreshAuthRequest,
    headers?: RefreshAuthHeaders,
 options?: SecondParameter<typeof generatedRequest<AuthResponse>>,) => {
      return generatedRequest<AuthResponse>(
      {url: `/auth/refresh`, method: 'POST',
      headers: {'Content-Type': 'application/json', ...headers},
      data: refreshAuthRequest
    },
      options);
    }

/**
 * Cookie mode authenticates the refresh cookie with same-origin Origin and matching X-CSRF-Token, even after access-token expiry; absence of a refresh cookie is an idempotent success without cookie writes. Native mode requires JWT/API-token authentication. Successful revocation may expire both session cookies.
 */
export const logout = (
    headers?: LogoutHeaders,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/auth/logout`, method: 'POST',
      headers
    },
      options);
    }

/**
 * Native API-token verification via Authorization: Bearer; records token use. No JSON request body.
 */
export const verifyApiToken = (

 options?: SecondParameter<typeof generatedRequest<VerifiedApiTokenResponse>>,) => {
      return generatedRequest<VerifiedApiTokenResponse>(
      {url: `/auth/verify-token`, method: 'POST'
    },
      options);
    }

/**
 * Changes password and revokes server refresh sessions. Does not write cookies; caller clears local access state after success.
 */
export const changePassword = (
    changePasswordRequest: ChangePasswordRequest,
 options?: SecondParameter<typeof generatedRequest<MessageResponse>>,) => {
      return generatedRequest<MessageResponse>(
      {url: `/auth/change-password`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: changePasswordRequest
    },
      options);
    }

export const getProfile = (

 options?: SecondParameter<typeof generatedRequest<ProfileResponse>>,) => {
      return generatedRequest<ProfileResponse>(
      {url: `/auth/profile`, method: 'GET'
    },
      options);
    }

/**
 * Replaces the four profile strings; omission takes the Go zero value. Avatar must reference an available owned upload.
 */
export const updateProfile = (
    updateProfileRequest: UpdateProfileRequest,
 options?: SecondParameter<typeof generatedRequest<ProfileResponse>>,) => {
      return generatedRequest<ProfileResponse>(
      {url: `/auth/profile`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: updateProfileRequest
    },
      options);
    }

/**
 * Changes only the signed-in user's home preset. Local custom widget arrangements remain on the device.
 */
export const updateHomePreset = (
    updateHomePresetRequest: UpdateHomePresetRequest,
 options?: SecondParameter<typeof generatedRequest<ProfileResponse>>,) => {
      return generatedRequest<ProfileResponse>(
      {url: `/auth/home-preset`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: updateHomePresetRequest
    },
      options);
    }

/**
 * Database summary is omitted after initialization.
 */
export const getSetupStatus = (

 options?: SecondParameter<typeof generatedRequest<SetupStatusResponse>>,) => {
      return generatedRequest<SetupStatusResponse>(
      {url: `/setup/status`, method: 'GET'
    },
      options);
    }

/**
 * Only before initialization. Requires configured setup token or direct loopback access. Opens/tests a database connection using the proposed configuration.
 */
export const testSetupDatabase = (
    testDatabaseRequest: TestDatabaseRequest,
    headers?: TestSetupDatabaseHeaders,
 options?: SecondParameter<typeof generatedRequest<DatabaseTestResponse>>,) => {
      return generatedRequest<DatabaseTestResponse>(
      {url: `/setup/test-database`, method: 'POST',
      headers: {'Content-Type': 'application/json', ...headers},
      data: testDatabaseRequest
    },
      options);
    }

/**
 * Only before initialization and under setup access policy. Tests the database and writes server configuration; restart_required is true. Does not switch the running database connection.
 */
export const applySetupDatabase = (
    testDatabaseRequest: TestDatabaseRequest,
    headers?: ApplySetupDatabaseHeaders,
 options?: SecondParameter<typeof generatedRequest<SetupAppliedResponse>>,) => {
      return generatedRequest<SetupAppliedResponse>(
      {url: `/setup/apply`, method: 'POST',
      headers: {'Content-Type': 'application/json', ...headers},
      data: testDatabaseRequest
    },
      options);
    }

/**
 * Current capability contract is version 1, reminder spending policy version 1, managed accounts are new_accounts_only, external cash interest is unsupported. Gate policy-bearing mutations at the adapter, not in the generated client.
 */
export const getDebtCapabilities = (

 options?: SecondParameter<typeof generatedRequest<DebtCapabilitiesResponse>>,) => {
      return generatedRequest<DebtCapabilitiesResponse>(
      {url: `/debt/capabilities`, method: 'GET'
    },
      options);
    }

export const listDebtPlans = (
    params?: ListDebtPlansParams,
 options?: SecondParameter<typeof generatedRequest<DebtPlanListResponse>>,) => {
      return generatedRequest<DebtPlanListResponse>(
      {url: `/debt/plans`, method: 'GET',
        params
    },
      options);
    }

/**
 * Strict JSON body. Preserve the original idempotency_key and immutable financial payload on retries; scope controls whether account_id is present.
 */
export const createDebtPlan = (
    createDebtPlanRequest: CreateDebtPlanRequest,
 options?: SecondParameter<typeof generatedRequest<DebtPlanResponse>>,) => {
      return generatedRequest<DebtPlanResponse>(
      {url: `/debt/plans`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: createDebtPlanRequest
    },
      options);
    }

export const getDebtPlan = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<DebtPlanResponse>>,) => {
      return generatedRequest<DebtPlanResponse>(
      {url: `/debt/plans/${encodeURIComponent(String(id))}`, method: 'GET'
    },
      options);
    }

export const bookDebtInterest = (
    id: string,
    debtInterestRequest: DebtInterestRequest,
 options?: SecondParameter<typeof generatedRequest<DebtOperationResponse>>,) => {
      return generatedRequest<DebtOperationResponse>(
      {url: `/debt/plans/${encodeURIComponent(String(id))}/interest`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: debtInterestRequest
    },
      options);
    }

/**
 * Strict immutable command with caller-owned idempotency_key. Exactly one debt target: account_id or standalone_plan_id. Amount equals allocations plus unplanned and unapplied amounts. External sources cannot fund cash_interest. No invented optimistic version field; conflicts reject.
 */
export const payDebt = (
    debtPaymentRequest: DebtPaymentRequest,
 options?: SecondParameter<typeof generatedRequest<DebtOperationResponse>>,) => {
      return generatedRequest<DebtOperationResponse>(
      {url: `/debt/payments`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: debtPaymentRequest
    },
      options);
    }

/**
 * At most 100 operations, ordered by created_at then ID descending. before is an owned operation ID cursor, not a timestamp. Account, plan and standalone filters also scope cursor lookup.
 */
export const listDebtOperations = (
    params?: ListDebtOperationsParams,
 options?: SecondParameter<typeof generatedRequest<DebtOperationListResponse>>,) => {
      return generatedRequest<DebtOperationListResponse>(
      {url: `/debt/operations`, method: 'GET',
        params
    },
      options);
    }

export const getDebtOperation = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<DebtOperationDetailsResponse>>,) => {
      return generatedRequest<DebtOperationDetailsResponse>(
      {url: `/debt/operations/${encodeURIComponent(String(id))}`, method: 'GET'
    },
      options);
    }

/**
 * Reallocation may name replace_operation_id. Preserve original key, target and financial payload across retries.
 */
export const allocateDebtOperation = (
    id: string,
    debtAllocateRequest: DebtAllocateRequest,
 options?: SecondParameter<typeof generatedRequest<DebtOperationResponse>>,) => {
      return generatedRequest<DebtOperationResponse>(
      {url: `/debt/operations/${encodeURIComponent(String(id))}/allocations`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: debtAllocateRequest
    },
      options);
    }

/**
 * Creates a new inverse operation against the original immutable operation ID. Body contains only the original caller-owned idempotency_key; no version or payment fields. Dependency, reconciliation and idempotency conflicts reject.
 */
export const reverseDebtOperation = (
    id: string,
    debtReverseRequest: DebtReverseRequest,
 options?: SecondParameter<typeof generatedRequest<DebtOperationResponse>>,) => {
      return generatedRequest<DebtOperationResponse>(
      {url: `/debt/operations/${encodeURIComponent(String(id))}/reverse`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: debtReverseRequest
    },
      options);
    }

/**
 * Reminder-based loan summary, distinct from managed debt plan/operation projections.
 */
export const getReminderDebtSummary = (

 options?: SecondParameter<typeof generatedRequest<ReminderDebtSummaryResponse>>,) => {
      return generatedRequest<ReminderDebtSummaryResponse>(
      {url: `/debt/summary`, method: 'GET'
    },
      options);
    }

/**
 * Current confirmed financial snapshot, contract version 1. Pending coverage keeps extended_net_worth null; unknown candidate amounts remain null. Source/target revisions are hashes; decision_revision is numeric.
 */
export const getNetWorth = (

 options?: SecondParameter<typeof generatedRequest<NetWorthResponse>>,) => {
      return generatedRequest<NetWorthResponse>(
      {url: `/net-worth`, method: 'GET'
    },
      options);
    }

/**
 * Appends a decision revision. expected_revision is numeric (zero for no prior decision), source_revision and represented_by_revision are distinct 64-character source hashes. Stale source or representation returns 40900. No idempotency key is accepted by this command.
 */
export const decideNetWorth = (
    netWorthDecisionRequest: NetWorthDecisionRequest,
 options?: SecondParameter<typeof generatedRequest<NetWorthResponse>>,) => {
      return generatedRequest<NetWorthResponse>(
      {url: `/net-worth/decisions`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: netWorthDecisionRequest
    },
      options);
    }

export const listReminders = (
    params?: ListRemindersParams,
 options?: SecondParameter<typeof generatedRequest<ReminderListResponse>>,) => {
      return generatedRequest<ReminderListResponse>(
      {url: `/reminders`, method: 'GET',
        params
    },
      options);
    }

/**
 * Creates without attached evidence. principal_spending_mode requires version-one reminder spending capability; policy gating belongs to the adapter.
 */
export const createReminder = (
    createReminderRequest: CreateReminderRequest,
 options?: SecondParameter<typeof generatedRequest<ReminderResponse>>,) => {
      return generatedRequest<ReminderResponse>(
      {url: `/reminders`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: createReminderRequest
    },
      options);
    }

export const getReminder = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<ReminderResponse>>,) => {
      return generatedRequest<ReminderResponse>(
      {url: `/reminders/${encodeURIComponent(String(id))}`, method: 'GET'
    },
      options);
    }

/**
 * Compatibility alias of PATCH with field-presence semantics.
 */
export const replaceReminderMetadata = (
    id: string,
    patchReminderRequest: PatchReminderRequest,
 options?: SecondParameter<typeof generatedRequest<ReminderResponse>>,) => {
      return generatedRequest<ReminderResponse>(
      {url: `/reminders/${encodeURIComponent(String(id))}`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: patchReminderRequest
    },
      options);
    }

export const updateReminder = (
    id: string,
    patchReminderRequest: PatchReminderRequest,
 options?: SecondParameter<typeof generatedRequest<ReminderResponse>>,) => {
      return generatedRequest<ReminderResponse>(
      {url: `/reminders/${encodeURIComponent(String(id))}`, method: 'PATCH',
      headers: {'Content-Type': 'application/json', },
      data: patchReminderRequest
    },
      options);
    }

export const deleteReminder = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/reminders/${encodeURIComponent(String(id))}`, method: 'DELETE'
    },
      options);
    }

/**
 * Toggles enabled state. Handler does not read a request body; existing Web may send {}.
 */
export const toggleReminder = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<ReminderResponse>>,) => {
      return generatedRequest<ReminderResponse>(
      {url: `/reminders/${encodeURIComponent(String(id))}/toggle`, method: 'PATCH'
    },
      options);
    }

/**
 * Preserve caller key across retries. Omitted/zero spending_policy_version retains the legacy contract. Web adapters must confirm capability before sending version 1 and must not silently fall back. Version 1 requires a real payment account and valid split totals; the service can inherit an omitted principal mode from the reminder and defaults omitted interest mode to new_expense.
 */
export const recordReminderPayment = (
    id: string,
    recordReminderPaymentRequest: RecordReminderPaymentRequest,
 options?: SecondParameter<typeof generatedRequest<ReminderResponse>>,) => {
      return generatedRequest<ReminderResponse>(
      {url: `/reminders/${encodeURIComponent(String(id))}/payment`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: recordReminderPaymentRequest
    },
      options);
    }

export const getStatisticsOverview = (
    params?: GetStatisticsOverviewParams,
 options?: SecondParameter<typeof generatedRequest<StatisticsOverviewResponse>>,) => {
      return generatedRequest<StatisticsOverviewResponse>(
      {url: `/statistics/overview`, method: 'GET',
        params
    },
      options);
    }

export const getCategoryStatistics = (
    params?: GetCategoryStatisticsParams,
 options?: SecondParameter<typeof generatedRequest<CategoryStatisticsResponse>>,) => {
      return generatedRequest<CategoryStatisticsResponse>(
      {url: `/statistics/categories`, method: 'GET',
        params
    },
      options);
    }

/**
 * Date buckets are daily for month, monthly for year, yearly for history; the strings are not always full dates.
 */
export const getStatisticsTrend = (
    params?: GetStatisticsTrendParams,
 options?: SecondParameter<typeof generatedRequest<StatisticsTrendResponse>>,) => {
      return generatedRequest<StatisticsTrendResponse>(
      {url: `/statistics/trend`, method: 'GET',
        params
    },
      options);
    }

/**
 * Historical account assets/debts from account balance logs, distinct from user-confirmed extended net worth.
 */
export const getAssetTrend = (
    params?: GetAssetTrendParams,
 options?: SecondParameter<typeof generatedRequest<AssetTrendResponse>>,) => {
      return generatedRequest<AssetTrendResponse>(
      {url: `/statistics/asset-trend`, method: 'GET',
        params
    },
      options);
    }

/**
 * Explicit user-triggered archive generation despite GET. Acquires the attachment-storage write barrier, blocking uploads, metadata edits, deletes and GC until a consistent database and file snapshot is captured. Includes soft-deleted financial records and attachments, validates integrity and export/restore size limits. It does not directly run attachment GC or save an automatic-backup file. Returns raw application/json with Content-Disposition and private,no-store; no success envelope, no binary schema. Do not prefetch, cache or automatically retry this expensive export.
 */
export const createBackup = (

 options?: SecondParameter<typeof generatedRequest<BackupArchive>>,) => {
      return generatedRequest<BackupArchive>(
      {url: `/backup`, method: 'GET'
    },
      options);
    }

/**
 * Returns public settings only; webhook addresses and secrets/passwords are hidden by model JSON tags. Reading may migrate stored credential encryption.
 */
export const getNotificationSettings = (

 options?: SecondParameter<typeof generatedRequest<NotificationSettingsResponse>>,) => {
      return generatedRequest<NotificationSettingsResponse>(
      {url: `/notifications/settings`, method: 'GET'
    },
      options);
    }

/**
 * Full settings update. Empty secret strings preserve existing credentials. Response excludes webhook addresses and secrets/passwords; notify_login is read-only here.
 */
export const updateNotificationSettings = (
    updateNotificationSettingsRequest: UpdateNotificationSettingsRequest,
 options?: SecondParameter<typeof generatedRequest<NotificationSettingsResponse>>,) => {
      return generatedRequest<NotificationSettingsResponse>(
      {url: `/notifications/settings`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: updateNotificationSettingsRequest
    },
      options);
    }

/**
 * Sends a real external test notification; an empty webhook uses the user's stored endpoint. Delivery failure is reported as data.success=false under HTTP success.
 */
export const testWecomNotification = (
    testWecomNotificationRequest: TestWecomNotificationRequest,
 options?: SecondParameter<typeof generatedRequest<NotificationTestResponse>>,) => {
      return generatedRequest<NotificationTestResponse>(
      {url: `/notifications/test/wecom`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: testWecomNotificationRequest
    },
      options);
    }

/**
 * Sends an external test notification, with stored endpoint/secret fallback for empty values. Inspect data.success.
 */
export const testDingtalkNotification = (
    testDingtalkNotificationRequest: TestDingtalkNotificationRequest,
 options?: SecondParameter<typeof generatedRequest<NotificationTestResponse>>,) => {
      return generatedRequest<NotificationTestResponse>(
      {url: `/notifications/test/dingtalk`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: testDingtalkNotificationRequest
    },
      options);
    }

/**
 * Sends an external test email. Empty smtp_password reuses the stored password, zero smtp_port defaults to 587. Inspect data.success.
 */
export const testEmailNotification = (
    testEmailNotificationRequest: TestEmailNotificationRequest,
 options?: SecondParameter<typeof generatedRequest<NotificationTestResponse>>,) => {
      return generatedRequest<NotificationTestResponse>(
      {url: `/notifications/test/email`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: testEmailNotificationRequest
    },
      options);
    }

/**
 * Sends an external test notification, with stored endpoint/secret fallback for empty values. Inspect data.success.
 */
export const testWebhookNotification = (
    testWebhookNotificationRequest: TestWebhookNotificationRequest,
 options?: SecondParameter<typeof generatedRequest<NotificationTestResponse>>,) => {
      return generatedRequest<NotificationTestResponse>(
      {url: `/notifications/test/webhook`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: testWebhookNotificationRequest
    },
      options);
    }

export const listLendings = (
    params?: ListLendingsParams,
 options?: SecondParameter<typeof generatedRequest<LendingListResponse>>,) => {
      return generatedRequest<LendingListResponse>(
      {url: `/lendings`, method: 'GET',
        params
    },
      options);
    }

/**
 * Creation requires idempotency_key although the legacy Web wrapper marks it optional. Attachments must be added after creation. create_transaction controls the linked financial effect.
 */
export const createLending = (
    createLendingRequest: CreateLendingRequest,
 options?: SecondParameter<typeof generatedRequest<LendingResponse>>,) => {
      return generatedRequest<LendingResponse>(
      {url: `/lendings`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: createLendingRequest
    },
      options);
    }

export const getLending = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<LendingResponse>>,) => {
      return generatedRequest<LendingResponse>(
      {url: `/lendings/${encodeURIComponent(String(id))}`, method: 'GET'
    },
      options);
    }

/**
 * Compatibility alias of PATCH; financial principal/account/date are immutable here.
 */
export const replaceLendingMetadata = (
    id: string,
    patchLendingRequest: PatchLendingRequest,
 options?: SecondParameter<typeof generatedRequest<LendingResponse>>,) => {
      return generatedRequest<LendingResponse>(
      {url: `/lendings/${encodeURIComponent(String(id))}`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: patchLendingRequest
    },
      options);
    }

export const updateLending = (
    id: string,
    patchLendingRequest: PatchLendingRequest,
 options?: SecondParameter<typeof generatedRequest<LendingResponse>>,) => {
      return generatedRequest<LendingResponse>(
      {url: `/lendings/${encodeURIComponent(String(id))}`, method: 'PATCH',
      headers: {'Content-Type': 'application/json', },
      data: patchLendingRequest
    },
      options);
    }

/**
 * Outstanding balance returns 40900. Deleting a settled lending does not roll back historical transactions.
 */
export const deleteLending = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/lendings/${encodeURIComponent(String(id))}`, method: 'DELETE'
    },
      options);
    }

/**
 * Preserve caller idempotency_key. Legacy keyless requests remain accepted. Returns the updated lending, not a repayment record; overpayment returns 42201.
 */
export const recordLendingRepayment = (
    id: string,
    recordLendingRepaymentRequest: RecordLendingRepaymentRequest,
 options?: SecondParameter<typeof generatedRequest<LendingResponse>>,) => {
      return generatedRequest<LendingResponse>(
      {url: `/lendings/${encodeURIComponent(String(id))}/repay`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: recordLendingRepaymentRequest
    },
      options);
    }

export const listLendingRecords = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<LendingRecordsResponse>>,) => {
      return generatedRequest<LendingRecordsResponse>(
      {url: `/lendings/${encodeURIComponent(String(id))}/records`, method: 'GET'
    },
      options);
    }

export const getLendingSummary = (

 options?: SecondParameter<typeof generatedRequest<LendingSummaryResponse>>,) => {
      return generatedRequest<LendingSummaryResponse>(
      {url: `/lendings/summary`, method: 'GET'
    },
      options);
    }

export const getEntryPath = (

 options?: SecondParameter<typeof generatedRequest<EntryPathResponse>>,) => {
      return generatedRequest<EntryPathResponse>(
      {url: `/system/entry-path`, method: 'GET'
    },
      options);
    }

export const setEntryPath = (
    setEntryPathRequest: SetEntryPathRequest,
 options?: SecondParameter<typeof generatedRequest<EntryPathResponse>>,) => {
      return generatedRequest<EntryPathResponse>(
      {url: `/system/entry-path`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: setEntryPathRequest
    },
      options);
    }

export const disableEntryPath = (

 options?: SecondParameter<typeof generatedRequest<EntryPathResponse>>,) => {
      return generatedRequest<EntryPathResponse>(
      {url: `/system/entry-path`, method: 'DELETE'
    },
      options);
    }

/**
 * draft=true generates a candidate without persisting; omission/false preserves the legacy behavior of applying the generated path immediately.
 */
export const generateEntryPath = (
    params?: GenerateEntryPathParams,
 options?: SecondParameter<typeof generatedRequest<GeneratedEntryPathResponse>>,) => {
      return generatedRequest<GeneratedEntryPathResponse>(
      {url: `/system/entry-path/generate`, method: 'POST',
        params
    },
      options);
    }

export const listAccountLogs = (
    params?: ListAccountLogsParams,
 options?: SecondParameter<typeof generatedRequest<AccountLogListResponse>>,) => {
      return generatedRequest<AccountLogListResponse>(
      {url: `/account-logs`, method: 'GET',
        params
    },
      options);
    }

export const listAccountLogsByAccount = (
    id: string,
    params?: ListAccountLogsByAccountParams,
 options?: SecondParameter<typeof generatedRequest<AccountLogListResponse>>,) => {
      return generatedRequest<AccountLogListResponse>(
      {url: `/account-logs/account/${encodeURIComponent(String(id))}`, method: 'GET',
        params
    },
      options);
    }

export const listApiTokens = (

 options?: SecondParameter<typeof generatedRequest<ApiTokenListResponse>>,) => {
      return generatedRequest<ApiTokenListResponse>(
      {url: `/api-tokens`, method: 'GET'
    },
      options);
    }

/**
 * Full token is disclosed only at creation. Omitted/null/empty scopes use the current allowed default scopes; zero expiry means no expiration.
 */
export const createApiToken = (
    createApiTokenRequest: CreateApiTokenRequest,
 options?: SecondParameter<typeof generatedRequest<CreatedApiTokenResponse>>,) => {
      return generatedRequest<CreatedApiTokenResponse>(
      {url: `/api-tokens`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: createApiTokenRequest
    },
      options);
    }

export const deleteApiToken = (
    id: number,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/api-tokens/${encodeURIComponent(String(id))}`, method: 'DELETE'
    },
      options);
    }

/**
 * JWT only. Sends a synthetic sample to the selected provider. The provider may bill for this request.
 */
export const probeQuickEntry = (
    quickEntryProbeRequest: QuickEntryProbeRequest,
 options?: SecondParameter<typeof generatedRequest<QuickEntryProbeResponse>>,) => {
      return generatedRequest<QuickEntryProbeResponse>(
      {url: `/ai/quick-entry/probe`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: quickEntryProbeRequest
    },
      options);
    }

/**
 * Remember a confirmed category and account, or suppress future suggestions for the merchant and direction.
 */
export const setMerchantPreference = (
    merchantPreferenceRequest: MerchantPreferenceRequest,
 options?: SecondParameter<typeof generatedRequest<MerchantPreferenceResponse>>,) => {
      return generatedRequest<MerchantPreferenceResponse>(
      {url: `/ai/quick-entry/merchant`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: merchantPreferenceRequest
    },
      options);
    }

/**
 * JWT only. Sends either text or a single JPEG/PNG up to 4 MiB to the selected provider. Never writes a transaction. Use entry_key as the idempotency_key for an authorized create.
 */
export const recognizeQuickEntry = (
    quickEntryRecognitionRequest: QuickEntryRecognitionRequest,
 options?: SecondParameter<typeof generatedRequest<QuickEntryCandidateResponse>>,) => {
      return generatedRequest<QuickEntryCandidateResponse>(
      {url: `/ai/quick-entry/recognize`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: quickEntryRecognitionRequest
    },
      options);
    }

/**
 * Returns provider metadata without a usable API key.
 */
export const listAIProviders = (

 options?: SecondParameter<typeof generatedRequest<AIProviderListResponse>>,) => {
      return generatedRequest<AIProviderListResponse>(
      {url: `/ai/providers`, method: 'GET'
    },
      options);
    }

export const createAIProvider = (
    saveAIProviderRequest: SaveAIProviderRequest,
 options?: SecondParameter<typeof generatedRequest<AIProviderResponse>>,) => {
      return generatedRequest<AIProviderResponse>(
      {url: `/ai/providers`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: saveAIProviderRequest
    },
      options);
    }

export const listAIProviderPresets = (

 options?: SecondParameter<typeof generatedRequest<AIProviderPresetsResponse>>,) => {
      return generatedRequest<AIProviderPresetsResponse>(
      {url: `/ai/providers/presets`, method: 'GET'
    },
      options);
    }

/**
 * Empty/omitted api_key retains the existing credential. Other metadata follows the full save request.
 */
export const updateAIProvider = (
    id: string,
    saveAIProviderRequest: SaveAIProviderRequest,
 options?: SecondParameter<typeof generatedRequest<AIProviderResponse>>,) => {
      return generatedRequest<AIProviderResponse>(
      {url: `/ai/providers/${encodeURIComponent(String(id))}`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: saveAIProviderRequest
    },
      options);
    }

export const deleteAIProvider = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/ai/providers/${encodeURIComponent(String(id))}`, method: 'DELETE'
    },
      options);
    }

/**
 * Calls the configured external AI provider; may incur cost. No JSON body. Existing Web uses a 15-second timeout supplied via request options.
 */
export const testAIProvider = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<DatabaseTestResponse>>,) => {
      return generatedRequest<DatabaseTestResponse>(
      {url: `/ai/providers/${encodeURIComponent(String(id))}/test`, method: 'POST'
    },
      options);
    }

/**
 * Before reading, marks interrupted inactive running/pending reports as failed in storage. This GET therefore has recovery writes and must not be treated as a pure read.
 */
export const listAIReports = (

 options?: SecondParameter<typeof generatedRequest<AIReportListResponse>>,) => {
      return generatedRequest<AIReportListResponse>(
      {url: `/ai/reports`, method: 'GET'
    },
      options);
    }

/**
 * Synchronous generation creates/persists a report, records a snapshot, calls an external provider (may incur cost), and persists success or failure. HTTP 201 wraps the report. Failures may leave a report row: read reports before retrying. No client idempotency key exists; never blindly retry. Existing Web supplies a 60-second timeout.
 */
export const generateAIReport = (
    generateAIReportRequest: GenerateAIReportRequest,
 options?: SecondParameter<typeof generatedRequest<AIReportResponse>>,) => {
      return generatedRequest<AIReportResponse>(
      {url: `/ai/reports/generate`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: generateAIReportRequest
    },
      options);
    }

/**
 * Before reading, marks interrupted inactive reports as failed in storage. Embedded snapshot_json/content_json remain JSON strings, not decoded objects.
 */
export const getAIReport = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<AIReportResponse>>,) => {
      return generatedRequest<AIReportResponse>(
      {url: `/ai/reports/${encodeURIComponent(String(id))}`, method: 'GET'
    },
      options);
    }

/**
 * Performs interrupted-report recovery, then deletes only an inactive report; active running/pending reports return 40900.
 */
export const deleteAIReport = (
    id: string,
 options?: SecondParameter<typeof generatedRequest<EmptyResponse>>,) => {
      return generatedRequest<EmptyResponse>(
      {url: `/ai/reports/${encodeURIComponent(String(id))}`, method: 'DELETE'
    },
      options);
    }

export const getAIReportSchedule = (

 options?: SecondParameter<typeof generatedRequest<AIReportScheduleResponse>>,) => {
      return generatedRequest<AIReportScheduleResponse>(
      {url: `/ai/schedule/settings`, method: 'GET'
    },
      options);
    }

/**
 * Updates only enabled/weekly_enabled/monthly_enabled/hour. Last-run markers are server-owned and preserved. Out-of-range hour is normalized by the service.
 */
export const updateAIReportSchedule = (
    updateAIReportScheduleRequest: UpdateAIReportScheduleRequest,
 options?: SecondParameter<typeof generatedRequest<AIReportScheduleResponse>>,) => {
      return generatedRequest<AIReportScheduleResponse>(
      {url: `/ai/schedule/settings`, method: 'PUT',
      headers: {'Content-Type': 'application/json', },
      data: updateAIReportScheduleRequest
    },
      options);
    }

/**
 * Runs due schedules for users, writes last-run markers and may generate reports with external provider calls. Explicit mutation, not a status read.
 */
export const triggerAIReportSchedule = (

 options?: SecondParameter<typeof generatedRequest<AIReportScheduleRunResponse>>,) => {
      return generatedRequest<AIReportScheduleRunResponse>(
      {url: `/ai/schedule/trigger`, method: 'POST'
    },
      options);
    }

/**
 * JWT only. Sends only the supplied text or cleaned JPEG/PNG to the selected model. Category and item matching is local. Never writes inventory.
 */
export const recognizeInventoryItem = (
    recognizeInventoryRequest: RecognizeInventoryRequest,
 options?: SecondParameter<typeof generatedRequest<InventoryRecognizeResponse>>,) => {
      return generatedRequest<InventoryRecognizeResponse>(
      {url: `/ai/inventory/recognize`, method: 'POST',
      headers: {'Content-Type': 'application/json', },
      data: recognizeInventoryRequest
    },
      options);
    }

export type AdjustAccountBalanceResult = NonNullable<Awaited<ReturnType<typeof adjustAccountBalance>>>
export type ListAccountsResult = NonNullable<Awaited<ReturnType<typeof listAccounts>>>
export type CreateAccountResult = NonNullable<Awaited<ReturnType<typeof createAccount>>>
export type GetAccountResult = NonNullable<Awaited<ReturnType<typeof getAccount>>>
export type ReplaceAccountMetadataResult = NonNullable<Awaited<ReturnType<typeof replaceAccountMetadata>>>
export type UpdateAccountResult = NonNullable<Awaited<ReturnType<typeof updateAccount>>>
export type DeleteAccountResult = NonNullable<Awaited<ReturnType<typeof deleteAccount>>>
export type ArchiveAccountResult = NonNullable<Awaited<ReturnType<typeof archiveAccount>>>
export type SortAccountsResult = NonNullable<Awaited<ReturnType<typeof sortAccounts>>>
export type ListCategoriesResult = NonNullable<Awaited<ReturnType<typeof listCategories>>>
export type CreateCategoryResult = NonNullable<Awaited<ReturnType<typeof createCategory>>>
export type GetCategoryResult = NonNullable<Awaited<ReturnType<typeof getCategory>>>
export type UpdateCategoryResult = NonNullable<Awaited<ReturnType<typeof updateCategory>>>
export type DeleteCategoryResult = NonNullable<Awaited<ReturnType<typeof deleteCategory>>>
export type ListTagsResult = NonNullable<Awaited<ReturnType<typeof listTags>>>
export type CreateTagResult = NonNullable<Awaited<ReturnType<typeof createTag>>>
export type GetTagResult = NonNullable<Awaited<ReturnType<typeof getTag>>>
export type UpdateTagResult = NonNullable<Awaited<ReturnType<typeof updateTag>>>
export type DeleteTagResult = NonNullable<Awaited<ReturnType<typeof deleteTag>>>
export type ListTransactionsResult = NonNullable<Awaited<ReturnType<typeof listTransactions>>>
export type CreateTransactionResult = NonNullable<Awaited<ReturnType<typeof createTransaction>>>
export type GetTransactionResult = NonNullable<Awaited<ReturnType<typeof getTransaction>>>
export type UpdateTransactionResult = NonNullable<Awaited<ReturnType<typeof updateTransaction>>>
export type DeleteTransactionResult = NonNullable<Awaited<ReturnType<typeof deleteTransaction>>>
export type UpdateTransactionAttachmentsResult = NonNullable<Awaited<ReturnType<typeof updateTransactionAttachments>>>
export type BatchUpdateTransactionsResult = NonNullable<Awaited<ReturnType<typeof batchUpdateTransactions>>>
export type BatchDeleteTransactionsResult = NonNullable<Awaited<ReturnType<typeof batchDeleteTransactions>>>
export type ListRecurringResult = NonNullable<Awaited<ReturnType<typeof listRecurring>>>
export type CreateRecurringResult = NonNullable<Awaited<ReturnType<typeof createRecurring>>>
export type ActRecurringResult = NonNullable<Awaited<ReturnType<typeof actRecurring>>>
export type ListTemplatesResult = NonNullable<Awaited<ReturnType<typeof listTemplates>>>
export type CreateTemplateResult = NonNullable<Awaited<ReturnType<typeof createTemplate>>>
export type DeleteTemplateResult = NonNullable<Awaited<ReturnType<typeof deleteTemplate>>>
export type ApplyTemplateResult = NonNullable<Awaited<ReturnType<typeof applyTemplate>>>
export type ListBudgetsResult = NonNullable<Awaited<ReturnType<typeof listBudgets>>>
export type GetBudgetSummaryResult = NonNullable<Awaited<ReturnType<typeof getBudgetSummary>>>
export type SetBudgetRevisionResult = NonNullable<Awaited<ReturnType<typeof setBudgetRevision>>>
export type SetTotalBudgetResult = NonNullable<Awaited<ReturnType<typeof setTotalBudget>>>
export type SetCategoryBudgetResult = NonNullable<Awaited<ReturnType<typeof setCategoryBudget>>>
export type DeleteBudgetResult = NonNullable<Awaited<ReturnType<typeof deleteBudget>>>
export type ListFamilyMembersResult = NonNullable<Awaited<ReturnType<typeof listFamilyMembers>>>
export type CreateFamilyMemberResult = NonNullable<Awaited<ReturnType<typeof createFamilyMember>>>
export type UpdateFamilyMemberResult = NonNullable<Awaited<ReturnType<typeof updateFamilyMember>>>
export type DeleteFamilyMemberResult = NonNullable<Awaited<ReturnType<typeof deleteFamilyMember>>>
export type IssueFamilyReportPassResult = NonNullable<Awaited<ReturnType<typeof issueFamilyReportPass>>>
export type RevokeFamilyReportPassResult = NonNullable<Awaited<ReturnType<typeof revokeFamilyReportPass>>>
export type ReadSharedFamilyReportResult = NonNullable<Awaited<ReturnType<typeof readSharedFamilyReport>>>
export type GetFamilySummaryResult = NonNullable<Awaited<ReturnType<typeof getFamilySummary>>>
export type GetFamilyStatisticsResult = NonNullable<Awaited<ReturnType<typeof getFamilyStatistics>>>
export type RestoreBackupResult = NonNullable<Awaited<ReturnType<typeof restoreBackup>>>
export type GetRestoreStatusResult = NonNullable<Awaited<ReturnType<typeof getRestoreStatus>>>
export type CancelRestoreOperationResult = NonNullable<Awaited<ReturnType<typeof cancelRestoreOperation>>>
export type UploadFileResult = NonNullable<Awaited<ReturnType<typeof uploadFile>>>
export type DeleteFileResult = NonNullable<Awaited<ReturnType<typeof deleteFile>>>
export type UploadAvatarResult = NonNullable<Awaited<ReturnType<typeof uploadAvatar>>>
export type ListUploadedFilesResult = NonNullable<Awaited<ReturnType<typeof listUploadedFiles>>>
export type DownloadFileResult = NonNullable<Awaited<ReturnType<typeof downloadFile>>>
export type GetInventoryResult = NonNullable<Awaited<ReturnType<typeof getInventory>>>
export type InitializeInventoryResult = NonNullable<Awaited<ReturnType<typeof initializeInventory>>>
export type CreateInventoryItemResult = NonNullable<Awaited<ReturnType<typeof createInventoryItem>>>
export type UpdateInventoryItemResult = NonNullable<Awaited<ReturnType<typeof updateInventoryItem>>>
export type CreateInventoryBatchResult = NonNullable<Awaited<ReturnType<typeof createInventoryBatch>>>
export type UpdateInventoryBatchResult = NonNullable<Awaited<ReturnType<typeof updateInventoryBatch>>>
export type CreateInventoryCategoryResult = NonNullable<Awaited<ReturnType<typeof createInventoryCategory>>>
export type UpdateInventoryCategoryResult = NonNullable<Awaited<ReturnType<typeof updateInventoryCategory>>>
export type DeleteInventoryCategoryResult = NonNullable<Awaited<ReturnType<typeof deleteInventoryCategory>>>
export type ListTransactionImportsResult = NonNullable<Awaited<ReturnType<typeof listTransactionImports>>>
export type PreviewTransactionImportResult = NonNullable<Awaited<ReturnType<typeof previewTransactionImport>>>
export type GetRecentTransactionImportResult = NonNullable<Awaited<ReturnType<typeof getRecentTransactionImport>>>
export type GetTransactionImportResult = NonNullable<Awaited<ReturnType<typeof getTransactionImport>>>
export type ValidateTransactionImportResult = NonNullable<Awaited<ReturnType<typeof validateTransactionImport>>>
export type GetImportReconciliationResult = NonNullable<Awaited<ReturnType<typeof getImportReconciliation>>>
export type CommitImportReconciliationResult = NonNullable<Awaited<ReturnType<typeof commitImportReconciliation>>>
export type CommitTransactionImportResult = NonNullable<Awaited<ReturnType<typeof commitTransactionImport>>>
export type RollbackTransactionImportResult = NonNullable<Awaited<ReturnType<typeof rollbackTransactionImport>>>
export type ExportTransactionsCsvResult = NonNullable<Awaited<ReturnType<typeof exportTransactionsCsv>>>
export type GetYearlyReportResult = NonNullable<Awaited<ReturnType<typeof getYearlyReport>>>
export type GetExportYearsResult = NonNullable<Awaited<ReturnType<typeof getExportYears>>>
export type GetAutoBackupSettingsResult = NonNullable<Awaited<ReturnType<typeof getAutoBackupSettings>>>
export type UpdateAutoBackupSettingsResult = NonNullable<Awaited<ReturnType<typeof updateAutoBackupSettings>>>
export type TriggerAutoBackupResult = NonNullable<Awaited<ReturnType<typeof triggerAutoBackup>>>
export type ListAutoBackupsResult = NonNullable<Awaited<ReturnType<typeof listAutoBackups>>>
export type GetHealthResult = NonNullable<Awaited<ReturnType<typeof getHealth>>>
export type GetAuthStatusResult = NonNullable<Awaited<ReturnType<typeof getAuthStatus>>>
export type InitializeAuthResult = NonNullable<Awaited<ReturnType<typeof initializeAuth>>>
export type LoginResult = NonNullable<Awaited<ReturnType<typeof login>>>
export type RefreshAuthResult = NonNullable<Awaited<ReturnType<typeof refreshAuth>>>
export type LogoutResult = NonNullable<Awaited<ReturnType<typeof logout>>>
export type VerifyApiTokenResult = NonNullable<Awaited<ReturnType<typeof verifyApiToken>>>
export type ChangePasswordResult = NonNullable<Awaited<ReturnType<typeof changePassword>>>
export type GetProfileResult = NonNullable<Awaited<ReturnType<typeof getProfile>>>
export type UpdateProfileResult = NonNullable<Awaited<ReturnType<typeof updateProfile>>>
export type UpdateHomePresetResult = NonNullable<Awaited<ReturnType<typeof updateHomePreset>>>
export type GetSetupStatusResult = NonNullable<Awaited<ReturnType<typeof getSetupStatus>>>
export type TestSetupDatabaseResult = NonNullable<Awaited<ReturnType<typeof testSetupDatabase>>>
export type ApplySetupDatabaseResult = NonNullable<Awaited<ReturnType<typeof applySetupDatabase>>>
export type GetDebtCapabilitiesResult = NonNullable<Awaited<ReturnType<typeof getDebtCapabilities>>>
export type ListDebtPlansResult = NonNullable<Awaited<ReturnType<typeof listDebtPlans>>>
export type CreateDebtPlanResult = NonNullable<Awaited<ReturnType<typeof createDebtPlan>>>
export type GetDebtPlanResult = NonNullable<Awaited<ReturnType<typeof getDebtPlan>>>
export type BookDebtInterestResult = NonNullable<Awaited<ReturnType<typeof bookDebtInterest>>>
export type PayDebtResult = NonNullable<Awaited<ReturnType<typeof payDebt>>>
export type ListDebtOperationsResult = NonNullable<Awaited<ReturnType<typeof listDebtOperations>>>
export type GetDebtOperationResult = NonNullable<Awaited<ReturnType<typeof getDebtOperation>>>
export type AllocateDebtOperationResult = NonNullable<Awaited<ReturnType<typeof allocateDebtOperation>>>
export type ReverseDebtOperationResult = NonNullable<Awaited<ReturnType<typeof reverseDebtOperation>>>
export type GetReminderDebtSummaryResult = NonNullable<Awaited<ReturnType<typeof getReminderDebtSummary>>>
export type GetNetWorthResult = NonNullable<Awaited<ReturnType<typeof getNetWorth>>>
export type DecideNetWorthResult = NonNullable<Awaited<ReturnType<typeof decideNetWorth>>>
export type ListRemindersResult = NonNullable<Awaited<ReturnType<typeof listReminders>>>
export type CreateReminderResult = NonNullable<Awaited<ReturnType<typeof createReminder>>>
export type GetReminderResult = NonNullable<Awaited<ReturnType<typeof getReminder>>>
export type ReplaceReminderMetadataResult = NonNullable<Awaited<ReturnType<typeof replaceReminderMetadata>>>
export type UpdateReminderResult = NonNullable<Awaited<ReturnType<typeof updateReminder>>>
export type DeleteReminderResult = NonNullable<Awaited<ReturnType<typeof deleteReminder>>>
export type ToggleReminderResult = NonNullable<Awaited<ReturnType<typeof toggleReminder>>>
export type RecordReminderPaymentResult = NonNullable<Awaited<ReturnType<typeof recordReminderPayment>>>
export type GetStatisticsOverviewResult = NonNullable<Awaited<ReturnType<typeof getStatisticsOverview>>>
export type GetCategoryStatisticsResult = NonNullable<Awaited<ReturnType<typeof getCategoryStatistics>>>
export type GetStatisticsTrendResult = NonNullable<Awaited<ReturnType<typeof getStatisticsTrend>>>
export type GetAssetTrendResult = NonNullable<Awaited<ReturnType<typeof getAssetTrend>>>
export type CreateBackupResult = NonNullable<Awaited<ReturnType<typeof createBackup>>>
export type GetNotificationSettingsResult = NonNullable<Awaited<ReturnType<typeof getNotificationSettings>>>
export type UpdateNotificationSettingsResult = NonNullable<Awaited<ReturnType<typeof updateNotificationSettings>>>
export type TestWecomNotificationResult = NonNullable<Awaited<ReturnType<typeof testWecomNotification>>>
export type TestDingtalkNotificationResult = NonNullable<Awaited<ReturnType<typeof testDingtalkNotification>>>
export type TestEmailNotificationResult = NonNullable<Awaited<ReturnType<typeof testEmailNotification>>>
export type TestWebhookNotificationResult = NonNullable<Awaited<ReturnType<typeof testWebhookNotification>>>
export type ListLendingsResult = NonNullable<Awaited<ReturnType<typeof listLendings>>>
export type CreateLendingResult = NonNullable<Awaited<ReturnType<typeof createLending>>>
export type GetLendingResult = NonNullable<Awaited<ReturnType<typeof getLending>>>
export type ReplaceLendingMetadataResult = NonNullable<Awaited<ReturnType<typeof replaceLendingMetadata>>>
export type UpdateLendingResult = NonNullable<Awaited<ReturnType<typeof updateLending>>>
export type DeleteLendingResult = NonNullable<Awaited<ReturnType<typeof deleteLending>>>
export type RecordLendingRepaymentResult = NonNullable<Awaited<ReturnType<typeof recordLendingRepayment>>>
export type ListLendingRecordsResult = NonNullable<Awaited<ReturnType<typeof listLendingRecords>>>
export type GetLendingSummaryResult = NonNullable<Awaited<ReturnType<typeof getLendingSummary>>>
export type GetEntryPathResult = NonNullable<Awaited<ReturnType<typeof getEntryPath>>>
export type SetEntryPathResult = NonNullable<Awaited<ReturnType<typeof setEntryPath>>>
export type DisableEntryPathResult = NonNullable<Awaited<ReturnType<typeof disableEntryPath>>>
export type GenerateEntryPathResult = NonNullable<Awaited<ReturnType<typeof generateEntryPath>>>
export type ListAccountLogsResult = NonNullable<Awaited<ReturnType<typeof listAccountLogs>>>
export type ListAccountLogsByAccountResult = NonNullable<Awaited<ReturnType<typeof listAccountLogsByAccount>>>
export type ListApiTokensResult = NonNullable<Awaited<ReturnType<typeof listApiTokens>>>
export type CreateApiTokenResult = NonNullable<Awaited<ReturnType<typeof createApiToken>>>
export type DeleteApiTokenResult = NonNullable<Awaited<ReturnType<typeof deleteApiToken>>>
export type ProbeQuickEntryResult = NonNullable<Awaited<ReturnType<typeof probeQuickEntry>>>
export type SetMerchantPreferenceResult = NonNullable<Awaited<ReturnType<typeof setMerchantPreference>>>
export type RecognizeQuickEntryResult = NonNullable<Awaited<ReturnType<typeof recognizeQuickEntry>>>
export type ListAIProvidersResult = NonNullable<Awaited<ReturnType<typeof listAIProviders>>>
export type CreateAIProviderResult = NonNullable<Awaited<ReturnType<typeof createAIProvider>>>
export type ListAIProviderPresetsResult = NonNullable<Awaited<ReturnType<typeof listAIProviderPresets>>>
export type UpdateAIProviderResult = NonNullable<Awaited<ReturnType<typeof updateAIProvider>>>
export type DeleteAIProviderResult = NonNullable<Awaited<ReturnType<typeof deleteAIProvider>>>
export type TestAIProviderResult = NonNullable<Awaited<ReturnType<typeof testAIProvider>>>
export type ListAIReportsResult = NonNullable<Awaited<ReturnType<typeof listAIReports>>>
export type GenerateAIReportResult = NonNullable<Awaited<ReturnType<typeof generateAIReport>>>
export type GetAIReportResult = NonNullable<Awaited<ReturnType<typeof getAIReport>>>
export type DeleteAIReportResult = NonNullable<Awaited<ReturnType<typeof deleteAIReport>>>
export type GetAIReportScheduleResult = NonNullable<Awaited<ReturnType<typeof getAIReportSchedule>>>
export type UpdateAIReportScheduleResult = NonNullable<Awaited<ReturnType<typeof updateAIReportSchedule>>>
export type TriggerAIReportScheduleResult = NonNullable<Awaited<ReturnType<typeof triggerAIReportSchedule>>>
export type RecognizeInventoryItemResult = NonNullable<Awaited<ReturnType<typeof recognizeInventoryItem>>>
