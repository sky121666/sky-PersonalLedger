import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { beforeAll, describe, expect, test } from 'vitest'

type Parameter = { name: string; in: string; required?: boolean; schema?: Record<string, unknown> }
type Operation = { operationId: string; parameters?: Parameter[]; requestBody?: object }
type Contract = {
  openapi: string
  servers: { url: string }[]
  paths: Record<string, Record<string, Operation>>
  components: { schemas: Record<string, Record<string, unknown>> }
}

const contractPath = new URL('../../contracts/openapi.json', import.meta.url)
const contract: Contract = existsSync(contractPath)
  ? JSON.parse(readFileSync(contractPath, 'utf8'))
  : { openapi: '', servers: [], paths: {}, components: { schemas: {} } }

let validate: (document: unknown, schema: Record<string, unknown>) => { valid: boolean; errors: unknown[] }

beforeAll(async () => {
  const localRequire = createRequire(import.meta.url)
  const fromOrval = createRequire(localRequire.resolve('orval'))
  const fromParser = createRequire(fromOrval.resolve('@scalar/openapi-parser'))
  const fromValidator = createRequire(fromParser.resolve('@scalar/openapi-validator'))
  const module = await import(pathToFileURL(fromValidator.resolve('@scalar/json-schema-validator')).href)
  validate = module.validate
})

function accepts(schemaName: string, payload: unknown): boolean {
  expect(contract.components.schemas, `Missing schema ${schemaName}`).toHaveProperty(schemaName)
  return validate({ payload }, {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    required: ['payload'],
    properties: { payload: { $ref: `#/components/schemas/${schemaName}` } },
    components: contract.components
  }).valid
}

describe('published HTTP wire contract', () => {
  test('publishes an OpenAPI 3.1 contract with relative paths for the shared API base URL', () => {
    expect(existsSync(contractPath), 'P1 must publish web/contracts/openapi.json').toBe(true)
    expect(contract.openapi).toBe('3.1.0')
    expect(contract.servers).toEqual([{ url: '/api/v1' }])
    expect(Object.keys(contract.paths).every(path => !path.startsWith('/api/v1/'))).toBe(true)
  })

  test.each([
    ['/accounts', ['get', 'post']],
    ['/accounts/{id}', ['get', 'put', 'patch', 'delete']],
    ['/accounts/{id}/archive', ['patch']],
    ['/accounts/sort', ['put']],
    ['/categories', ['get', 'post']],
    ['/categories/{id}', ['get', 'put', 'delete']],
    ['/tags', ['get', 'post']],
    ['/tags/{id}', ['get', 'put', 'delete']],
    ['/transactions', ['get', 'post']],
    ['/transactions/{id}', ['get', 'put', 'delete']],
    ['/transactions/{id}/attachments', ['patch']],
    ['/transactions/batch-delete', ['post']],
    ['/templates', ['get', 'post']],
    ['/templates/{id}', ['delete']],
    ['/templates/{id}/apply', ['post']],
    ['/budgets', ['get']],
    ['/budgets/summary', ['get']],
    ['/budgets/revisions', ['post']],
    ['/budgets/total', ['post']],
    ['/budgets/category', ['post']],
    ['/budgets/{id}', ['delete']],
    ['/family/members', ['get', 'post']],
    ['/family/members/{id}', ['put', 'delete']],
    ['/family/summary', ['get']],
    ['/family/statistics', ['get']],
    ['/restore', ['post']],
    ['/restore/{operationID}', ['get']],
    ['/restore/{operationID}/cancel', ['post']],
    ['/upload', ['post', 'delete']],
    ['/upload/avatar', ['post']],
    ['/upload/list', ['get']],
    ['/upload/download', ['get']],
    ['/inventory', ['get']],
    ['/inventory/initialize', ['post']],
    ['/inventory/items', ['post']],
    ['/inventory/items/{id}', ['put']],
    ['/inventory/items/{id}/batches', ['post']],
    ['/inventory/items/{id}/batches/{batchID}', ['put']],
    ['/inventory/categories', ['post']],
    ['/inventory/categories/{id}', ['put', 'delete']]
  ] as const)('covers %s with its registered methods', (path, methods) => {
    for (const method of methods) expect(contract.paths[path] ?? {}, `${method.toUpperCase()} ${path}`).toHaveProperty(method)
  })

  test('publishes every scalar transaction filter and both family time filters', () => {
    const names = contract.paths['/transactions']?.get?.parameters?.map(parameter => parameter.name)
    expect(names?.sort()).toEqual([
      'scope', 'member_id', 'unassigned_member', 'uncategorized', 'tag_name', 'with_summary',
      'include_system', 'min_amount', 'max_amount', 'page', 'page_size', 'start_date', 'end_date',
      'type', 'account_id', 'category_id', 'keyword'
    ].sort())
    for (const path of ['/family/summary', '/family/statistics']) {
      expect(contract.paths[path]?.get?.parameters?.map(parameter => parameter.name)).toEqual(['month', 'period'])
    }
  })

  test('preserves decimal JSON numbers and nullable transaction references', () => {
    const body = {
      type: 'expense', amount: 12.34, account_id: 'account-1',
      category_id: null, to_account_id: null, member_id: null, paid_by_member_id: null,
      transaction_date: '2026-11-04', idempotency_key: 'create-transaction-1'
    }
    expect(accepts('CreateTransactionRequest', body)).toBe(true)
    expect(accepts('CreateTransactionRequest', { ...body, amount: '12.34' })).toBe(false)
    expect(accepts('CreateTransactionRequest', { ...body, amount: 0 })).toBe(false)
    expect(accepts('CreateTransactionRequest', { ...body, amount: -12.34 })).toBe(false)
    expect(accepts('Money', 12.34)).toBe(true)
    expect(accepts('Money', '1234')).toBe(false)
  })

  test('distinguishes omission from explicit null when patching account metadata', () => {
    expect(accepts('UpdateAccountRequest', {})).toBe(true)
    expect(accepts('UpdateAccountRequest', {
      payment_day: null, billing_day: null, credit_limit: null,
      interest_rate: null, start_date: null, target_date: null,
      icon: null, color: null, remark: null
    })).toBe(true)
    expect(accepts('UpdateAccountRequest', { name: null })).toBe(false)
    expect(accepts('UpdateAccountRequest', { credit_limit: 1234.56 })).toBe(true)
  })

  test('keeps unknown budget allowances null instead of inventing zero', () => {
    const item = {
      id: 'budget-1', category_id: null, amount: null, spent: 12.34,
      remaining: null, percentage: null, alert_threshold: 80,
      scope_basis: 'unknown', latest_revision: 2, revision: 0,
      effective_month: '', is_active: false
    }
    expect(accepts('BudgetItem', item)).toBe(true)
    expect(accepts('BudgetItem', { ...item, amount: '12.34' })).toBe(false)
  })

  test('requires template application idempotency and transaction edit/delete revisions', () => {
    expect(accepts('ApplyTemplateRequest', {})).toBe(false)
    expect(accepts('ApplyTemplateRequest', { idempotency_key: 'apply-1', amount: null })).toBe(true)
    expect(accepts('DeleteTransactionRequest', {})).toBe(false)
    expect(accepts('DeleteTransactionRequest', { expected_revision: 'sha256-revision' })).toBe(true)
    expect(accepts('BatchDeleteTransactionsRequest', { ids: ['transaction-1'] })).toBe(false)
    expect(accepts('BatchDeleteTransactionsRequest', {
      ids: ['transaction-1'], expected_revisions: { 'transaction-1': 'sha256-revision' }
    })).toBe(true)
  })

  test.each(['unknown', 'not_committed', 'committed_pending', 'completed'])('preserves restore outcome %s on success and error bodies', state => {
    const result = { operation_id: '41f95d54-f6fa-4637-942c-7b9f8f5d17a4', state, warnings: ['attachment pending'] }
    expect(accepts('RestoreResult', result)).toBe(true)
    expect(accepts('RestoreErrorResponse', { code: 50302, message: 'pending', data: result })).toBe(true)
    expect(accepts('RestoreResult', { ...result, state: 'failed' })).toBe(false)
  })

  test('requires inventory request identity and optimistic versions, including DELETE bodies', () => {
    const item = {
      name: '牛奶', spec: '1L', category_id: null, appearance: null,
      batch: { location: '冰箱', status: 'have', expires_on: '2026-11-10' },
      request_id: 'inventory-request-1'
    }
    expect(accepts('CreateInventoryItemRequest', item)).toBe(true)
    const { request_id: omitted, ...withoutIdentity } = item
    expect(omitted).toBe('inventory-request-1')
    expect(accepts('CreateInventoryItemRequest', withoutIdentity)).toBe(false)
    expect(accepts('DeleteInventoryCategoryRequest', { version: 3 })).toBe(true)
    expect(accepts('DeleteInventoryCategoryRequest', {})).toBe(false)
    expect(accepts('DeleteInventoryCategoryRequest', { version: 3, unexpected: true })).toBe(false)
  })

  test('allows the backend to omit data entirely for a successful void operation', () => {
    expect(accepts('EmptyResponse', { code: 0, message: 'ok' })).toBe(true)
    expect(accepts('EmptyResponse', { code: 0, message: 'ok', data: null })).toBe(true)
    expect(accepts('EmptyResponse', { message: 'ok' })).toBe(false)
  })

  test('upload listing returns path strings and permits a nil Go slice for an empty existing directory', () => {
    expect(accepts('UploadListResponse', {
      code: 0, message: 'ok', data: { files: ['1/transactions/id/receipt.png'] }
    })).toBe(true)
    expect(accepts('UploadListResponse', { code: 0, message: 'ok', data: { files: null } })).toBe(true)
    expect(accepts('UploadListResponse', {
      code: 0, message: 'ok', data: { files: [{ filename: 'receipt.png' }] }
    })).toBe(false)
  })

  test('upload listing accepts safe categories outside the multipart upload whitelist', () => {
    const categorySchema = contract.paths['/upload/list']?.get?.parameters
      ?.find(parameter => parameter.name === 'category')?.schema
    expect(categorySchema).toBeDefined()
    const querySchema = {
      type: 'object',
      required: ['category'],
      properties: { category: categorySchema }
    }
    expect(validate({ category: 'other' }, querySchema).valid).toBe(true)
    expect(validate({ category: 'avatars' }, querySchema).valid).toBe(true)
    expect(validate({ category: '' }, querySchema).valid).toBe(false)
  })

  test('budget revision money remains a decimal number and rejects extra fractional precision', () => {
    const body = {
      effective_month: '2026-11', expected_revision: 0, amount: 12.34,
      alert_threshold: 80, is_active: true, category_id: null, member_id: null
    }
    expect(accepts('SetBudgetRevisionRequest', body)).toBe(true)
    expect(accepts('SetBudgetRevisionRequest', { ...body, amount: '12.34' })).toBe(false)
    expect(accepts('SetBudgetRevisionRequest', { ...body, amount: 12.345 })).toBe(false)
    expect(accepts('SetBudgetRevisionRequest', { ...body, expected_revision: null })).toBe(false)
  })
})
