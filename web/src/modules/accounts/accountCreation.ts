import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import { authApi } from '@/platform/session/api'
import type { CreateAccountParams } from './api'
import { createIdempotencyKey } from '@/utils/formSubmission'
import { currentQueryIdentity, publishLedgerChange } from '@/platform/query'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'

interface AccountCreationIntent {
  key: string
  attempt: number
  payload: CreateAccountParams
}
type StorageAccess = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Rejection = { owner: number; key: string; attempt: number }
const rejections = new Set<(record: Rejection) => void>()

export const accountCreationPendingMessage = '上次账户创建结果待确认，请使用原内容重试。关闭弹窗或刷新页面会保留本次请求。'

function accountJournal(owner: number, storage: StorageAccess) {
  const storageKey = `personal-ledger:account-creation-write:v1:${owner}`
  function read(): AccountCreationIntent | null {
    try {
      const raw = storage.getItem(storageKey)
      if (raw === null) return null
      const record = JSON.parse(raw), payload = record?.payload
      if (record.version !== 1 || record.owner !== owner ||
        typeof record.key !== 'string' || !/^[0-9a-f-]{36}$/i.test(record.key) ||
        !Number.isSafeInteger(record.attempt) || record.attempt < 0 ||
        !payload || Array.isArray(payload) || payload.idempotency_key !== record.key ||
        typeof payload.name !== 'string' || !payload.name.trim() ||
        typeof payload.type !== 'string' || !Number.isFinite(payload.initial_balance)) throw Error('invalid account intent')
      return record
    } catch {
      throw Error('无法读取账户确认记录，已暂停新建。请恢复当前浏览器会话存储后重试。')
    }
  }
  function save(record: AccountCreationIntent) {
    try { storage.setItem(storageKey, JSON.stringify({ ...record, version: 1, owner })) }
    catch { throw Error('无法保存账户确认记录，尚未发送请求。请恢复会话存储后重试。') }
  }
  function clear(record: AccountCreationIntent) {
    const current = read()
    if (current?.key !== record.key || current.attempt !== record.attempt) return false
    try { storage.removeItem(storageKey) }
    catch { throw Error('账户结果已返回，但确认记录未能清理。请恢复会话存储后再次确认。') }
    return true
  }
  return { read, save, clear }
}

export function useAccountCreation(storage: () => StorageAccess = () => sessionStorage) {
  const pending = shallowRef<AccountCreationIntent | null>(null)
  const ready = ref(false)
  const saving = ref(false)
  const error = ref('')
  const terminal = ref<'conflict' | 'deleted' | null>(null)
  const locked = computed(() => !ready.value || saving.value || !!pending.value)
  let generation = 0
  let owner = 0
  let journal: ReturnType<typeof accountJournal> | null = null
  const receiveRejection = (record: Rejection) => {
    if (owner === record.owner && pending.value?.key === record.key && pending.value.attempt === record.attempt) {
      pending.value = null
      terminal.value = null
    }
  }
  rejections.add(receiveRejection)
  function close() {
    generation += 1
    ready.value = false
    saving.value = false
    journal = null
  }
  onBeforeUnmount(() => { close(); rejections.delete(receiveRejection) })

  async function restore() {
    close()
    const current = generation
    pending.value = null
    terminal.value = null
    error.value = ''
    try {
      const profile = await authApi.getProfile()
      if (current !== generation) return false
      if (!Number.isSafeInteger(profile.id) || profile.id <= 0) throw Error('无法确认当前账户所有者')
      const next = accountJournal(profile.id, storage())
      const record = next.read()
      owner = profile.id
      journal = next
      pending.value = record
      ready.value = true
      if (record) error.value = accountCreationPendingMessage
      return true
    } catch (cause) {
      if (current === generation) error.value = errorMessage(cause, '无法确认当前用户，请重新打开后重试。')
      return false
    }
  }

  async function submit<T>(build: () => CreateAccountParams, send: (payload: CreateAccountParams) => Promise<T>) {
    if (!ready.value || saving.value || !journal) return null
    const current = generation, activeJournal = journal, activeOwner = owner
    let sent: AccountCreationIntent | null = null
    let confirmed = false
    saving.value = true
    error.value = ''
    try {
      const profile = await authApi.getProfile()
      if (current !== generation) return null
      if (profile.id !== activeOwner) {
        ready.value = false
        throw Error('当前用户已变化，请重新打开后确认操作。')
      }
      let record = activeJournal.read() || pending.value
      if (!record) {
        const key = createIdempotencyKey()
        record = { key, attempt: 0, payload: { ...JSON.parse(JSON.stringify(build())), idempotency_key: key } }
      }
      sent = { ...record, attempt: record.attempt + 1 }
      activeJournal.save(sent)
      pending.value = sent
      terminal.value = null
      const queryOwner = currentQueryIdentity()
      const result = await send(JSON.parse(JSON.stringify(sent.payload)))
      confirmed = true
      void publishLedgerChange({ kind: 'account' }, queryOwner)
      if (!activeJournal.clear(sent)) throw Error('账户确认记录已变化，请继续使用原请求确认。')
      if (current !== generation) return null
      pending.value = null
      return { result, payload: sent.payload }
    } catch (cause) {
      const rejection = cause as { status?: number; code?: number } | null
      let cleanupError = ''
      if (sent && !confirmed && sent.attempt === 1 && !(cause instanceof SessionUnavailableError) && [400, 404, 422].includes(rejection?.status ?? 0)) {
        try {
          if (activeJournal.clear(sent)) {
            const rejected = { owner: activeOwner, key: sent.key, attempt: sent.attempt }
            for (const listener of rejections) listener(rejected)
          }
        } catch (issue) { cleanupError = errorMessage(issue, accountCreationPendingMessage) }
      }
      if (current !== generation) return null
      terminal.value = rejection?.status === 409 && rejection.code === 40903 ? 'conflict'
        : rejection?.status === 409 && rejection.code === 40913 ? 'deleted' : null
      error.value = cleanupError || (terminal.value === 'deleted'
        ? '原账户已被删除，本次不会重新创建。请核对账户后结束本次确认。'
        : terminal.value === 'conflict'
          ? '原请求与已保存的账户创建内容冲突。请核对账户后结束本次确认。'
          : pending.value ? accountCreationPendingMessage : errorMessage(cause, '账户创建失败，请重试。'))
      return null
    } finally {
      if (current === generation) saving.value = false
    }
  }
  function finishConfirmation() {
    if (!ready.value || saving.value || !terminal.value || !journal || !pending.value) return false
    try {
      if (!journal.clear(pending.value)) throw Error('账户确认记录已变化，请重新确认。')
      pending.value = null
      terminal.value = null
      error.value = ''
      return true
    } catch (cause) {
      error.value = errorMessage(cause, '确认记录未能清理，请重试。')
      return false
    }
  }
  return { pending, ready, saving, error, terminal, locked, restore, close, submit, finishConfirmation }
}

function errorMessage(cause: unknown, fallback: string) {
  return (cause as { message?: string } | null)?.message || fallback
}
