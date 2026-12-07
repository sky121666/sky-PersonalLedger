import type { PreferenceEnvelope, PreferenceValues } from '../../app/workspace/home/preferences'
import type { TransactionDraft } from '../../modules/transactions/drafts'
import type { CreateTransactionParams } from '../../modules/transactions/api'
import type { DebtPaymentPayload } from '../../modules/liabilities/debtApi'

export const compatibilityOwner = {
  origin: 'http://127.0.0.1:30550',
  apiBase: '/api/v1',
  userId: 928,
} as const

export const compatibilityProvenance = {
  capturedOn: '2026-11-05',
  basis: 'Existing source codecs and repository fixtures; synthetic anonymized values, not exported Demo records',
  sideEffects: 'Data/factories only; no storage, network, migration or credential access',
} as const

export const legacyThemeSamples = [
  { id: 'missing', raw: null, resolved: 'system' },
  { id: 'light', raw: 'light', resolved: 'light' },
  { id: 'dark', raw: 'dark', resolved: 'dark' },
  { id: 'system', raw: 'system', resolved: 'system' },
  { id: 'corrupt', raw: '{broken', resolved: 'system' },
  { id: 'unknown-raw', raw: 'sepia', resolved: 'system' },
  { id: 'version-looking-raw', raw: '{"version":99,"value":{"mode":"dark"}}', resolved: 'system' },
] as const

export const appearanceCompatibilitySamples = [
  { id: 'missing', raw: null, status: 'missing' },
  {
    id: 'classic-dark',
    raw: '{"version":1,"revision":"t0-appearance","value":{"themeId":"classic","mode":"dark"}}',
    status: 'valid',
  },
  { id: 'corrupt', raw: '{broken', status: 'invalid' },
  {
    id: 'unknown-version',
    raw: '{"version":99,"revision":"t0-future","value":{"themeId":"classic","mode":"dark"}}',
    status: 'unsupported',
  },
  {
    id: 'unknown-theme',
    raw: '{"version":1,"revision":"t0-historical","value":{"themeId":"historical-unavailable","mode":"system"}}',
    status: 'valid',
  },
] as const

export const workspaceNavigationSample: PreferenceEnvelope<PreferenceValues['navigation']> = {
  version: 1,
  revision: 't0-navigation-revision',
  value: {
    mode: 'rail',
    pinned: ['home', 'transactions', 'statistics', 'budgets', 'inventory', 'more'],
  },
}

export const workspaceHomeSample: PreferenceEnvelope<PreferenceValues['home']> = {
  version: 1,
  revision: 't0-home-revision',
  value: {
    widgets: [
      { id: 'net-assets', kind: 'netAssets', config: {}, sizes: { desktop: 'medium', mobile: 'medium' } },
      { id: 'budget', kind: 'budget', config: {}, sizes: { desktop: 'small', mobile: 'medium' } },
      { id: 'account-bank', kind: 'account', config: { accountId: 'bank' }, sizes: { desktop: 'small', mobile: 'small' } },
    ],
    orders: {
      desktop: ['net-assets', 'budget', 'account-bank'],
      mobile: ['account-bank', 'net-assets', 'budget'],
    },
  },
}

export const workspaceCompatibilitySamples = [
  { id: 'missing', raw: null, status: 'missing' },
  { id: 'corrupt', raw: '{broken', status: 'invalid' },
  { id: 'empty-revision', raw: '{"version":1,"revision":"","value":{}}', status: 'invalid' },
  { id: 'unknown-version', raw: '{"version":99,"revision":"t0-future","value":{}}', status: 'unsupported' },
] as const

export const compatibilityRequestKey = '12345678-1234-4234-9234-123456789abc'
export const legacyTransactionMarker = { version: 1 } as const
export const compatibilityAttachmentBytes = [84, 48, 32, 97, 116, 116, 97, 99, 104, 109, 101, 110, 116, 10] as const

export function createTransactionDraftSamples() {
  const bytes = Uint8Array.from(compatibilityAttachmentBytes).buffer
  const form = {
    type: 'expense' as const, amount: '12.34', account_id: 'bank', to_account_id: '', category_id: 'food',
    member_id: 'member', paid_by_member_id: '', tag_names: ['兼容样本'],
    transaction_date: '2026-10-28T12:00', remark: '脱敏的未提交备注',
    images: '["928/transactions/transaction/original.pdf"]',
  }
  const legacyBlob: TransactionDraft = {
    version: 1, userId: compatibilityOwner.userId, apiBase: compatibilityOwner.apiBase,
    targetId: 'transaction', revision: 't0-draft-revision', updatedAt: 1793160000000,
    form, initialForm: JSON.stringify({ ...form, remark: '脱敏原备注' }),
    editVersion: 'fixture-transaction-version-1',
    originalImages: form.images,
    originalCategory: { id: 'food', name: '餐饮', type: 'expense', icon: 'utensils', color: '#34c759' },
    editConflict: '',
    files: [{
      id: 't0-attachment', name: 'compatibility.pdf', type: 'application/pdf', lastModified: 1793160000000,
      blob: new Blob([bytes], { type: 'application/pdf' }), path: '', status: 'failed',
    }],
  }
  const { blob: _blob, ...fileMetadata } = legacyBlob.files[0]!
  const persistedBytes = { ...legacyBlob, files: [{ ...fileMetadata, bytes }] }
  return { legacyBlob, persistedBytes }
}

const transactionPayload: CreateTransactionParams = {
  type: 'expense' as const, amount: 12.34, account_id: 'bank', category_id: 'food',
  member_id: 'member', transaction_date: '2026-10-28T04:00:00Z',
  remark: '脱敏原请求', tags: '["兼容样本"]', images: '',
  idempotency_key: compatibilityRequestKey,
}

const netWorthOwner = JSON.stringify([compatibilityOwner.origin, compatibilityOwner.apiBase, compatibilityOwner.userId])

export const pendingCompatibilitySamples = {
  transactionLegacy: {
    version: 1, userId: compatibilityOwner.userId, key: compatibilityRequestKey, attempt: 2, payload: transactionPayload,
  },
  transaction: {
    version: 1, userId: compatibilityOwner.userId, apiBase: compatibilityOwner.apiBase,
    key: compatibilityRequestKey, attempt: 2, payload: transactionPayload, draftRevision: 't0-new-draft-revision',
  },
  account: {
    version: 1, owner: compatibilityOwner.userId, key: compatibilityRequestKey, attempt: 1,
    payload: {
      name: '脱敏账户', type: 'bank_card', initial_balance: 0, icon: '', color: '#34c759',
      idempotency_key: compatibilityRequestKey,
    },
  },
  template: {
    version: 1, userId: compatibilityOwner.userId, kind: 'template',
    templateID: 't0-template', templateName: '脱敏模板', key: compatibilityRequestKey, attempt: 2,
    payload: { amount: 12.34, transaction_date: '2026-10-28T04:00:00Z', idempotency_key: compatibilityRequestKey },
  },
  lending: {
    version: 1, userId: compatibilityOwner.userId, kind: 'lending', key: compatibilityRequestKey, attempt: 2,
    payload: { type: 'lend_out', contact_name: '脱敏联系人', principal: 12.34, lend_date: '2026-10-28', idempotency_key: compatibilityRequestKey },
  },
  debt: {
    version: 1, userId: compatibilityOwner.userId, kind: 'payment', target: 'card',
    key: compatibilityRequestKey, attempt: 2,
    payload: {
      account_id: 'card', source_kind: 'account', source_account_id: 'bank', amount: 12.34,
      allocations: [{ plan_id: 'plan', principal: 12, booked_interest: 0.34, cash_interest: 0 }],
      unplanned_amount: 0, unapplied_amount: 0, occurred_at: '2026-10-28T04:00:00Z',
    } satisfies DebtPaymentPayload,
  },
  repayment: {
    version: 1, kind: 'reminder', targetId: 't0-reminder', key: compatibilityRequestKey, attempt: 2,
    owner: compatibilityOwner,
    payload: { amount: 12.34, accountId: 'bank', principal: 12, interest: 0.34 },
  },
  ownerlessRepayment: {
    version: 1, kind: 'lending', targetId: 't0-lending', key: compatibilityRequestKey, attempt: 2,
    payload: { amount: 12.34, record_date: '2026-10-28' },
  },
  inventory: {
    version: 1, kind: 'category', requestId: compatibilityRequestKey,
    body: { name: '脱敏食品分类', parent_id: null, kind: 'food', appearance: null, sort_order: 0 },
    draft: {
      editing: null,
      item: { name: '脱敏物品', spec: '250ml', category_id: null, appearance: null },
      batch: { location: '冷藏', status: 'have', expires_on: '2026-11-10' },
    },
  },
  netWorth: {
    version: 1, owner: netWorthOwner, nonce: compatibilityRequestKey, attempt: 2,
    payload: {
      source_type: 'lending', source_id: 't0-lending', source_revision: 'a'.repeat(64),
      expected_revision: 3, decision: 'represented',
      represented_by_type: 'account', represented_by_id: 'bank', represented_by_revision: 'b'.repeat(64),
    },
  },
} as const

export const restoreCompatibilitySamples = [
  { id: 'current-unversioned', record: { id: compatibilityRequestKey, filename: 'anonymized-ledger.json' } },
  { id: 'explicit-v1', record: { version: 1, id: compatibilityRequestKey, filename: 'anonymized-ledger.json' } },
  {
    id: 'known-not-committed',
    record: {
      id: compatibilityRequestKey, filename: 'anonymized-ledger.json',
      notCommitted: { operation_id: compatibilityRequestKey, state: 'not_committed', warnings: ['脱敏兼容提示'] },
    },
  },
] as const

export const restoreOutcomeSamples = ['unknown', 'not_committed', 'committed_pending', 'completed'].map(state => ({
  operation_id: compatibilityRequestKey, state,
}))

export const restorationNoticeSample = {
  owner: `${compatibilityOwner.apiBase}:${compatibilityOwner.userId}`,
  result: { operation_id: compatibilityRequestKey, state: 'completed' },
} as const

export const historicalContentAppearanceSamples = [
  { owner: 'accounts', id: 'bank', icon: '', color: '#34c759' },
  { owner: 'classification', id: 'food', icon: 'utensils', color: '#34c759' },
  { owner: 'family', id: 'member', color: '#007aff' },
] as const

export function createCompatibilityStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  const storage: Storage = {
    get length() { return values.size },
    key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
    removeItem: key => { values.delete(key) },
    clear: () => { values.clear() },
  }
  return { storage, values }
}

export function createCompatibilityTransactions(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `t0-transaction-${index + 1}`,
    type: 'expense' as const,
    amount: 12.34,
    account_id: 'bank',
    account: {
      id: 'bank', name: '日常银行卡', type: 'bank_card' as const, icon: '', color: '#007aff',
      current_balance: 8800, initial_balance: 8800, total_paid: 0, sort_order: 0,
      is_archived: false, debt_tracking_mode: 'legacy' as const,
    },
    category_id: 'food',
    category: { id: 'food', name: '餐饮', type: 'expense' as const, icon: 'utensils', color: '#007aff', sort_order: 0 },
    transaction_date: '2026-10-28T12:00:00+08:00',
    remark: `脱敏兼容明细 ${index + 1}`,
    source: 'manual' as const,
    tags: '[]',
    attachments: '',
    member_id: 'member',
    edit_version: `t0-transaction-version-${index + 1}`,
  }))
}
