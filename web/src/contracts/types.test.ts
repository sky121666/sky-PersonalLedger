import { expectTypeOf, test } from 'vitest'
import type { AxiosRequestConfig } from 'axios'
import type {
  Account, ApplyTemplateRequest, BudgetItem, CreateInventoryItemRequest, CreateTransactionRequest,
  DeleteInventoryCategoryRequest, DeleteTransactionRequest, Money, RestoreErrorResponse, RestoreState,
  TransactionDetailResponse, UpdateAccountRequest, UpdateTransactionRequest, UploadFileRequest,
  AIReportResponse, BackupArchive, DebtCapabilities, DebtPaymentRequest, NetWorthCandidate,
  NetWorthDecisionRequest, RecordReminderPaymentRequest
} from './generated/model'
import type { createBackup, createTransaction, deleteTransaction, downloadFile, generateAIReport, uploadFile } from './generated/ledger'

test('generated DTOs retain decimal, nullable and optimistic identity types', () => {
  expectTypeOf<Money>().toEqualTypeOf<number>()
  expectTypeOf<Account['credit_limit']>().toEqualTypeOf<number | null>()
  expectTypeOf<Account['payment_day']>().toEqualTypeOf<number | null>()
  expectTypeOf<UpdateAccountRequest['payment_day']>().toEqualTypeOf<number | null | undefined>()
  expectTypeOf<CreateTransactionRequest['category_id']>().toEqualTypeOf<string | null | undefined>()
  expectTypeOf<BudgetItem['amount']>().toEqualTypeOf<number | null>()
  expectTypeOf<Pick<UpdateTransactionRequest, 'expected_revision'>>().toEqualTypeOf<{ expected_revision: string }>()
  expectTypeOf<DeleteTransactionRequest>().toEqualTypeOf<{ expected_revision: string }>()
  expectTypeOf<Pick<ApplyTemplateRequest, 'idempotency_key'>>().toEqualTypeOf<{ idempotency_key: string }>()
  expectTypeOf<Pick<CreateInventoryItemRequest, 'request_id'>>().toEqualTypeOf<{ request_id: string }>()
  expectTypeOf<DeleteInventoryCategoryRequest>().toEqualTypeOf<{ version: number }>()
})

test('generated requests return the wire envelope or a raw Blob and accept request options', () => {
  expectTypeOf<Awaited<ReturnType<typeof createTransaction>>>().toEqualTypeOf<TransactionDetailResponse>()
  expectTypeOf<Awaited<ReturnType<typeof downloadFile>>>().toEqualTypeOf<Blob>()
  expectTypeOf<Parameters<typeof deleteTransaction>[1]>().toEqualTypeOf<DeleteTransactionRequest>()
  expectTypeOf<Parameters<typeof uploadFile>[0]>().toEqualTypeOf<UploadFileRequest>()
  expectTypeOf<UploadFileRequest['file']>().toEqualTypeOf<Blob | File>()
  expectTypeOf<Parameters<typeof deleteTransaction>[2]>().toEqualTypeOf<AxiosRequestConfig | undefined>()
  expectTypeOf<RestoreState>().toEqualTypeOf<'unknown' | 'not_committed' | 'committed_pending' | 'completed'>()
  expectTypeOf<NonNullable<RestoreErrorResponse['data']>['state']>().toEqualTypeOf<RestoreState>()
})

test('expanded DTOs keep capability versions, caller keys, nullable money and distinct revision types', () => {
  expectTypeOf<DebtCapabilities['contract_version']>().toEqualTypeOf<1>()
  expectTypeOf<DebtCapabilities['reminder_spending_policy_version']>().toEqualTypeOf<1>()
  expectTypeOf<DebtPaymentRequest['idempotency_key']>().toEqualTypeOf<string>()
  expectTypeOf<RecordReminderPaymentRequest['spending_policy_version']>().toEqualTypeOf<0 | 1 | undefined>()
  expectTypeOf<NetWorthCandidate['amount']>().toEqualTypeOf<number | null>()
  expectTypeOf<NetWorthCandidate['decision_revision']>().toEqualTypeOf<number>()
  expectTypeOf<NetWorthDecisionRequest['expected_revision']>().toEqualTypeOf<number | undefined>()
  expectTypeOf<NetWorthDecisionRequest['source_revision']>().toEqualTypeOf<string>()
  expectTypeOf<Awaited<ReturnType<typeof createBackup>>>().toEqualTypeOf<BackupArchive>()
  expectTypeOf<Awaited<ReturnType<typeof generateAIReport>>>().toEqualTypeOf<AIReportResponse>()
})
