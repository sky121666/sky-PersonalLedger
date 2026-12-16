import dayjs from 'dayjs'
import { parseTransactionTags } from '@/utils/tagValues'
import type { QueryIdentity } from '@/platform/query'
import { ledgerStamp, offlineQueue, type OfflineEntry } from './offlineQueue'
import type { Transaction, CreateTransactionParams } from './api'
import { createIdempotencyKey } from '@/utils/formSubmission'
import { createTransactionJournal, readPendingTransactionWrite, type PendingTransactionWrite } from './transactionWriteJournal'
import { transactionDraftDatabase, type DraftDatabase } from './draftDatabase'

export interface TransactionForm {
  type: 'income' | 'expense' | 'transfer'
  amount: string
  account_id: string
  to_account_id: string
  category_id: string
  member_id: string
  paid_by_member_id: string
  tag_names: string[]
  transaction_date: string
  remark: string
  images: string
}
export interface DraftFile {
  id: string
  name: string
  type: string
  lastModified: number
  blob: Blob
  path: string
  status: 'pending' | 'failed' | 'uploaded'
}
export interface DraftContent {
  form: TransactionForm
  initialForm: string
  editVersion: string
  originalImages: string
  originalCategory: Transaction['category'] | null
  editConflict: string
  files: DraftFile[]
}
export interface TransactionDraft extends DraftContent {
  version: 1
  userId: number
  apiBase: string
  targetId: string | null
  revision: string
  updatedAt: number
}

export class DraftConflictError extends Error {
  constructor() { super('另一处编辑已更新此草稿。当前输入仍在，请关闭后重新打开核对，未覆盖另一份草稿。') }
}

function formIsValid(form: any): form is TransactionForm {
  return form && ['income', 'expense', 'transfer'].includes(form.type)
    && ['amount', 'account_id', 'to_account_id', 'category_id', 'member_id', 'paid_by_member_id',
      'transaction_date', 'remark', 'images'].every(key => typeof form[key] === 'string')
    && Array.isArray(form.tag_names) && form.tag_names.every((tag: unknown) => typeof tag === 'string')
}

function contentIsValid(content: any): content is DraftContent {
  return content && formIsValid(content.form) && typeof content.initialForm === 'string'
    && ['editVersion', 'originalImages', 'editConflict'].every(key => typeof content[key] === 'string')
    && Array.isArray(content.files) && content.files.every((file: DraftFile) =>
      file && typeof file.id === 'string' && typeof file.name === 'string' && typeof file.type === 'string'
      && Number.isFinite(file.lastModified) && typeof file.path === 'string'
      && ['pending', 'failed', 'uploaded'].includes(file.status) && file.blob instanceof Blob)
}

export function createDraftRepository(userId: number, database: DraftDatabase = transactionDraftDatabase, apiBase = '/api/v1') {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw Error('尚未确认当前用户，不能读取草稿')
  const prefix = `${encodeURIComponent(apiBase)}:${userId}:`
  const draftKey = (targetId: string | null) => prefix + 'draft:' + (targetId === null ? 'new' : `edit:${targetId}`)
  const writeKey = prefix + 'write'
  function draft(value: any): TransactionDraft | null {
    if (value === undefined) return null
    // File/Blob storage is unreliable in WebKit. Decode persisted raw bytes,
    // while still accepting drafts saved by an earlier browser build.
    if (Array.isArray(value?.files)) value = { ...value, files: value.files.map((file: any) =>
      file?.bytes instanceof ArrayBuffer ? { ...file, blob: new Blob([file.bytes], { type: file.type }) } : file) }
    if (!value || value.version !== 1 || value.userId !== userId || value.apiBase !== apiBase
      || !(value.targetId === null || typeof value.targetId === 'string' && value.targetId)
      || typeof value.revision !== 'string' || !value.revision || !Number.isFinite(value.updatedAt)
      || !contentIsValid(value)) throw Error('草稿版本不支持或内容已损坏，原记录已保留，未自动覆盖')
    return value as TransactionDraft
  }
  function pending(value: any): (PendingTransactionWrite & { draftRevision?: string }) | null {
    if (value === undefined) return null
    if (value.apiBase !== apiBase) throw Error('未确认记账的服务范围不匹配，已暂停发送')
    const record = readPendingTransactionWrite(value, userId)
    return typeof value.draftRevision === 'string' ? { ...record, draftRevision: value.draftRevision } : record
  }
  function pendingValue(record: PendingTransactionWrite, draftRevision?: string) {
    return { version: 1, userId, apiBase, ...record, draftRevision }
  }
  function finish(record: PendingTransactionWrite) {
    return database.changeMany([writeKey, draftKey(null)], ([current, snapshot]) => {
      const stored = pending(current)
      if (stored?.key !== record.key || stored.attempt !== record.attempt) {
        return { values: [current, snapshot], result: { completed: false, draft: null as TransactionDraft | null } }
      }
      const saved = draft(snapshot)
      const retained = !stored.draftRevision || saved?.revision !== stored.draftRevision ? saved : null
      return { values: [undefined, retained ? snapshot : undefined], result: { completed: true, draft: retained } }
    })
  }
  return {
    async read(targetId: string | null) {
      const saved = draft(await database.read(draftKey(targetId)))
      if (saved && saved.targetId !== targetId) throw Error('草稿目标不匹配，原记录已保留')
      return saved
    },
    async list() {
      return (await database.scan(prefix + 'draft:')).map(draft).filter((item): item is TransactionDraft => !!item)
        .sort((left, right) => right.updatedAt - left.updatedAt)
    },
    async save(targetId: string | null, revision: string | null, content: DraftContent) {
      if (!contentIsValid(content)) return Promise.reject(Error('草稿内容不可保存，当前输入已保留'))
      // Whitelist form fields: credentials and arbitrary component state never
      // enter persistent records.
      const form: TransactionForm = {
        type: content.form.type, amount: content.form.amount, account_id: content.form.account_id,
        to_account_id: content.form.to_account_id, category_id: content.form.category_id,
        member_id: content.form.member_id, paid_by_member_id: content.form.paid_by_member_id,
        tag_names: [...content.form.tag_names], transaction_date: content.form.transaction_date,
        remark: content.form.remark, images: content.form.images,
      }
      const files = await Promise.all(content.files.map(async file => ({
        id: file.id, name: file.name, type: file.type, lastModified: file.lastModified,
        bytes: await file.blob.arrayBuffer(), path: file.path, status: file.status,
      })))
      const update = (current: unknown) => {
        const saved = draft(current)
        if ((saved?.revision || null) !== revision) throw new DraftConflictError()
        const value = {
          version: 1, userId, apiBase, targetId, revision: createIdempotencyKey(), updatedAt: Date.now(),
          form, initialForm: content.initialForm, editVersion: content.editVersion,
          originalImages: content.originalImages,
          originalCategory: content.originalCategory ? {
            id: content.originalCategory.id, name: content.originalCategory.name, type: content.originalCategory.type,
            icon: content.originalCategory.icon, color: content.originalCategory.color,
          } : null,
          editConflict: content.editConflict,
          files,
        }
        return { value, result: draft(value)! }
      }
      if (targetId !== null) return database.change(draftKey(targetId), update)
      return database.changeMany([draftKey(null), writeKey], ([current, intent]) => {
        if (pending(intent)) throw Error('另一处正在确认这笔记账，当前输入仍在，请先核对原请求')
        const next = update(current)
        return { values: [next.value, intent], result: next.result }
      })
    },
    enqueue(identity: QueryIdentity, revision: string | null, payload: CreateTransactionParams, stamp: string) {
      if (identity.userId !== userId || identity.apiBase !== apiBase) throw Error('账本已变化，请重新打开')
      const queue = offlineQueue(identity, database)
      const entry = queue.prepare(payload, stamp)
      return database.changeMany([draftKey(null), writeKey, queue.prefix + entry.key], ([snapshot, intent, existing]) => {
        const saved = draft(snapshot)
        if (!saved || saved.targetId !== null || saved.revision !== revision || pending(intent) || existing !== undefined
          || ledgerStamp(identity) !== stamp) throw new DraftConflictError()
        if (saved.files.length || saved.form.images) throw Error('含附件的记账仅保留草稿，请联网后保存')
        return { values: [undefined, undefined, entry], result: undefined }
      })
    },
    recoverRejected(identity: QueryIdentity, entry: OfflineEntry) {
      if (identity.userId !== userId || identity.apiBase !== apiBase) throw Error('账本已变化，请重新打开')
      const queue = offlineQueue(identity, database)
      return database.changeMany([draftKey(null), writeKey, queue.prefix + entry.key], ([snapshot, intent, raw]) => {
        if (snapshot !== undefined || pending(intent)) throw Error('请先处理现有的新记账草稿或待确认记账')
        const stored = queue.checked(raw)
        if (stored.key !== entry.key || stored.attempt !== entry.attempt || stored.state !== 'rejected'
          || stored.stamp !== ledgerStamp(identity)) throw Error('同步状态已变化，请重新核对')
        const p = stored.payload
        const form: TransactionForm = {
          type: p.type, amount: String(p.amount), account_id: p.account_id, to_account_id: p.to_account_id || '',
          category_id: p.category_id || '', member_id: p.member_id || '', paid_by_member_id: p.paid_by_member_id || '',
          transaction_date: dayjs(p.transaction_date).format('YYYY-MM-DDTHH:mm'), remark: p.remark || '',
          tag_names: parseTransactionTags(p.tags), images: '',
        }
        const restored: TransactionDraft = {
          version: 1, userId, apiBase, targetId: null, revision: createIdempotencyKey(), updatedAt: Date.now(),
          form, initialForm: '{}', editVersion: '', originalImages: '', originalCategory: null, editConflict: '', files: [],
        }
        return { values: [restored, undefined, undefined], result: undefined }
      })
    },
    remove(targetId: string | null, revision: string | null) {
      return database.change(draftKey(targetId), current => {
        const saved = draft(current)
        if (saved && saved.revision !== revision) throw new DraftConflictError()
        return { value: undefined, result: undefined }
      })
    },
    discard(targetId: string | null, revision: string | null) {
      // Discard only this editor's snapshot. A stale tab can close without
      // removing a newer draft or the snapshot of an uncertain request.
      return database.changeMany([draftKey(targetId), writeKey], ([current, intent]) => {
        const saved = draft(current)
        const keep = saved?.revision !== revision || targetId === null && !!pending(intent)
        return { values: [keep ? current : undefined, intent], result: undefined }
      })
    },
    journal: {
      async read() {
        // Preserve the old session intent before removing it. A failed migration
        // cannot turn an uncertain transaction into a new request.
        const legacyJournal = createTransactionJournal(userId)
        const legacy = legacyJournal.read()
        if (!legacy) return pending(await database.read(writeKey))
        // A tab may retain a copied sessionStorage intent after another tab
        // completed it. Import each identity once, atomically with its marker.
        const markerKey = prefix + 'legacy:' + legacy.key
        const saved = await database.changeMany([writeKey, markerKey], ([current, marker]) => {
          const stored = pending(current)
          if (marker !== undefined) {
            if ((marker as { version?: number })?.version !== 1) throw Error('记账迁移记录版本不支持，原记录已保留')
            return { values: [current, marker], result: stored }
          }
          if (stored && (stored.key !== legacy.key || JSON.stringify(stored.payload) !== JSON.stringify(legacy.payload))) {
            throw Error('不同窗口存在两笔待确认记账，请先核对明细，原请求均已保留')
          }
          const record = stored && stored.attempt >= legacy.attempt ? stored : legacy
          const value = pendingValue(record, stored?.draftRevision)
          return { values: [value, { version: 1 }], result: pending(value) }
        })
        // The durable marker already prevents reimport if this tab cannot
        // remove its old source. Never remove the source before the commit.
        try { legacyJournal.clear(legacy) } catch { /* Durable state is authoritative. */ }
        return saved
      },
      stage(payload: CreateTransactionParams, revision: string | null) {
        return database.changeMany([writeKey, draftKey(null)], ([current, snapshot]) => {
          if (pending(current)) throw Error('已有待确认记账，请重新打开，先确认原请求')
          if (!revision || draft(snapshot)?.revision !== revision) throw new DraftConflictError()
          const key = createIdempotencyKey()
          const record = { key, payload: { ...JSON.parse(JSON.stringify(payload)), idempotency_key: key }, attempt: 0, draftRevision: revision }
          return { values: [pendingValue(record, revision), snapshot], result: record }
        })
      },
      attempt(record: PendingTransactionWrite) {
        return database.change(writeKey, current => {
          const stored = pending(current)
          if (!stored || stored.key !== record.key) throw Error('原记账已在另一处确认或状态已变化，请关闭后核对明细')
          const next = { ...stored, payload: JSON.parse(JSON.stringify(stored.payload)), attempt: stored.attempt + 1 }
          return { value: pendingValue(next, stored.draftRevision), result: next }
        })
      },
      clear(record: PendingTransactionWrite) {
        return database.change(writeKey, current => {
          const stored = pending(current)
          if (stored?.key !== record.key || stored.attempt !== record.attempt) return { value: current, result: false }
          return { value: undefined, result: true }
        })
      },
      finish,
      async complete(record: PendingTransactionWrite) { return (await finish(record)).completed },
    },
  }
}
