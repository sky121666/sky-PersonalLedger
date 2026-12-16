import { ref, computed } from 'vue'
import { createIdempotencyKey } from '@/utils/formSubmission'
import { readRestoreResult, type RestoreResult } from '@/platform/http/restoreResult'
import { withRestoreLock, type RestoreLock } from './restoreLock'
import { publishLedgerRestoration } from '@/platform/session/restoration'
import { BackupArchiveVersion } from '@/contracts/generated/model'

export type { RestoreResult } from '@/platform/http/restoreResult'
interface PendingRestore { id: string; filename: string; notCommitted?: RestoreResult; cancelAttempt?: string }
interface RestoreTransport {
  send(file: File, id: string): Promise<RestoreResult>
  check(id: string): Promise<RestoreResult>
  cancel?(id: string): Promise<RestoreResult>
}

const restoreKey = (owner: string) => `personal-ledger:restore:v1:${encodeURIComponent(owner)}`

// The settings row only needs an indicator. Do not surface filenames or
// interpret an uncertain or unreadable operation as a failed restore.
export function restoreIndicator(owner: string) {
  try {
    return localStorage.getItem(restoreKey(owner)) === null ? '' : '待核对'
  } catch {
    return '存储不可用'
  }
}

export function createRestoreSession(storage: Storage, owner: string, transport: RestoreTransport, lock: RestoreLock = withRestoreLock) {
  const key = restoreKey(owner)
  const pending = ref<PendingRestore | null>(null)
  const result = ref<RestoreResult | null>(null)
  const busy = ref(false)
  const error = ref('')
  const blocked = ref(false)
  const active = ref(true)
  const verifiedUnknown = ref(false)
  const canCancel = computed(() => active.value && !busy.value && !blocked.value && !!transport.cancel &&
    verifiedUnknown.value && result.value?.state === 'unknown' && result.value.operation_id === pending.value?.id)
  function requireFreshCheck() { verifiedUnknown.value = false }
  function invalidate() { active.value = false }
  function read() {
    const raw = storage.getItem(key)
    if (raw === null) return null
    const item = JSON.parse(raw)
    if (!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/.test(item?.id) || typeof item.filename !== 'string' ||
      ('version' in item && item.version !== 1)) throw Error('无法读取上次恢复记录，请保留浏览器数据并核对账本，暂不能开始新的恢复。')
    return item as PendingRestore
  }
  function load() {
    if (!active.value) return
    verifiedUnknown.value = false
    try {
      pending.value = read()
      if (pending.value?.id !== result.value?.operation_id) result.value = null
      blocked.value = false; error.value = ''
    }
    catch { blocked.value = true; error.value = '无法读取上次恢复记录，暂不能开始新的恢复。请恢复浏览器存储后重试。' }
  }
  function accept(value: RestoreResult, id: string) {
    const checked = readRestoreResult(value, id)
    if (!checked) throw Error('恢复结果无效，请继续核对，勿重复提交。')
    if (active.value && pending.value?.id === id) {
      result.value = checked
      verifiedUnknown.value = checked.state === 'unknown'
    }
    // A late response must never advance or rewind a newer restore.
    if (read()?.id === id) publishLedgerRestoration(owner, checked)
  }
  async function check() {
    if (busy.value || !active.value) return
    load()
    if (!pending.value || blocked.value) return
    const known = readRestoreResult(pending.value.notCommitted, pending.value.id)
    if (known?.state === 'not_committed') { result.value = known; return }
    busy.value = true
    const id = pending.value.id
    try { accept(await transport.check(id), id) }
    catch { error.value = '暂时无法核对恢复结果。请稍后再试，勿重复恢复。' }
    finally { busy.value = false }
  }
  async function cancel(id: string, stillCurrent: () => boolean) {
    if (!canCancel.value || !transport.cancel || pending.value?.id !== id || !stillCurrent()) return
    const previous = pending.value.cancelAttempt
    busy.value = true
    verifiedUnknown.value = false
    error.value = ''
    try {
      // Consume this status check across tabs. A failed request needs a fresh
      // check and confirmation, even if the tab closes during the request.
      const attempt = createIdempotencyKey()
      const claimed = await lock(key, () => {
        if (!active.value || !stillCurrent()) return false
        const current = read()
        if (current?.id !== id || current.notCommitted || current.cancelAttempt !== previous) return false
        storage.setItem(key, JSON.stringify({ ...current, cancelAttempt: attempt }))
        return true
      })
      if (!active.value || !stillCurrent()) return
      function ownsAttempt() {
        if (!active.value || !stillCurrent()) return false
        const current = read()
        if (claimed && current?.id === id && current.cancelAttempt === attempt && !current.notCommitted) return true
        load()
        error.value = '恢复记录已变化，请重新核对。'
        return false
      }
      if (!ownsAttempt()) return
      const outcome = await transport.cancel(id)
      if (!ownsAttempt()) return
      accept(outcome, id)
      if (outcome.state === 'unknown') error.value = '尚未确认终止，请稍后核对恢复结果。'
    } catch {
      if (active.value) error.value = '未能确认终止，请核对恢复结果。旧版服务可能不支持终止。'
    } finally {
      verifiedUnknown.value = false
      busy.value = false
    }
  }
  async function acknowledge() {
    if (busy.value || !active.value || !pending.value || pending.value.id !== result.value?.operation_id || !['completed', 'not_committed'].includes(result.value?.state || '')) return false
    busy.value = true
    try {
      return await lock(key, () => {
        if (!active.value) return false
        if (read()?.id !== pending.value?.id) { load(); result.value = null; return false }
        const final = result.value
        if (!final || final.operation_id !== pending.value?.id || !['completed', 'not_committed'].includes(final.state)) return false
        if (final.state === 'completed') {
          // Do not drop the fence until the new ledger identity survives a
          // reload, even when the best-effort cross-tab notice failed.
          const noticeKey = 'personal-ledger:restoration:v1:' + encodeURIComponent(owner)
          const notice = JSON.stringify({ owner, result: { operation_id: final.operation_id, state: final.state } })
          storage.setItem(noticeKey, notice)
          if (storage.getItem(noticeKey) !== notice) throw Error('未能保存账本恢复标识')
        }
        storage.removeItem(key); pending.value = null; result.value = null; error.value = ''; return true
      })
    } catch { blocked.value = true; error.value = '恢复结果已确认，但本地记录无法清理。请恢复浏览器存储后重试。'; return false }
    finally { busy.value = false }
  }
  async function start(file: File) {
    if (busy.value || !active.value) return
    busy.value = true
    let record: PendingRestore | null = null
    let claimedId = ''
    try {
      record = await lock(key, () => {
        if (!active.value) return null
        load()
        if (pending.value || blocked.value) return null
        const next = { id: createIdempotencyKey(), filename: file.name }
        storage.setItem(key, JSON.stringify(next))
        claimedId = next.id
        pending.value = next; result.value = null
        return next
      })
    } catch { blocked.value = true; error.value = '无法启用跨窗口保护或保存恢复标识，尚未发送。请允许浏览器存储后重试。' }
    if (!record || !active.value) {
      try {
        if (claimedId) await lock(key, () => {
          if (read()?.id === claimedId) { storage.removeItem(key); pending.value = null; blocked.value = false }
          else if (active.value) { load(); result.value = null }
        })
      } catch { blocked.value = true; error.value = '恢复尚未发送，但本地占位记录无法释放。请保留浏览器记录并恢复存储后重试。' }
      finally { busy.value = false }
      return
    }
    try { accept(await transport.send(file, record.id), record.id) }
    catch (e) {
      const known = readRestoreResult((e as { restoreResult?: unknown })?.restoreResult, record.id)
      if (known) {
        accept(known, record.id)
        if (known.state === 'not_committed') {
          if (e instanceof Error) error.value = e.message
          // Pre-validation may fail before a server journal can be created.
          // Retain its explicit non-commit result across closing/reopening too.
          try {
            await lock(key, () => {
              const current = read()
              if (current?.id === record.id) { current.notCommitted = known; storage.setItem(key, JSON.stringify(current)); pending.value = current }
            })
          } catch { error.value += ' 本地结果未能保存，请保持此窗口并核对结果。' }
        }
      }
      else if (active.value) {
        result.value = { operation_id: record.id, state: 'unknown' }
        try { accept(await transport.check(record.id), record.id) }
        catch { error.value = '请求中断，恢复结果尚未确认。请核对结果，勿重复提交。' }
      }
    } finally { busy.value = false }
  }
  const canStart = computed(() => active.value && !busy.value && !blocked.value && !pending.value)
  load()
  return { pending, result, busy, error, blocked, canStart, canCancel, requireFreshCheck, start, check, cancel, acknowledge, load, invalidate }
}

// This is a local compatibility notice, not a substitute for server validation.
export function restoreFileWarnings(value: unknown): string[] {
  const data = value as { version?: unknown; transactions?: { source?: string; import_fingerprint?: unknown }[] }
  if (!data || typeof data.version !== 'string') throw Error('这不是可识别的完整备份。交易 CSV/JSON 请使用“交易导入”。')
  if (!(Object.values(BackupArchiveVersion) as readonly string[]).includes(data.version)) {
    if (!/^2\.[1-7]$/.test(data.version)) throw Error('这不是当前支持的完整备份：未知版本。请保留原文件，勿重复恢复。')
    return ['旧备份缺少导入去重记录。恢复后再次导入相同文件可能重复入账，请先核对已有交易；系统不会自动补齐旧的去重记录。']
  }
  if (Array.isArray(data.transactions) && data.transactions.some(row => row?.source === 'import' && !row.import_fingerprint)) return ['部分历史导入交易缺少去重记录，再次导入对应文件可能重复入账，请先核对；系统不会自动补齐旧的去重记录。']
  return []
}
