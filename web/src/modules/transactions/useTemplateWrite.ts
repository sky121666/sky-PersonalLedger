import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useQueryIdentity } from '@/platform/query'
import { authApi } from '@/modules/identity'
import {
  captureCreationRejection, createCreationJournal, creationConflict, onCreationRejection,
  type CreationCommand, type PendingCreationWrite,
} from '@/utils/creationWriteJournal'
import { requireTransactionOwner } from './queries'
import { templateCommands } from './commands'

const pendingMessage = '上次操作结果待确认，请使用原内容重试确认。关闭弹窗或刷新页面会保留这次操作。'

export function useTemplateWrite() {
  const identity = useQueryIdentity()
  const pending = shallowRef<PendingCreationWrite | null>(null)
  const error = ref('')
  const ready = ref(false)
  const restoring = ref(false)
  const saving = ref(false)
  const terminal = ref<'conflict' | 'deleted' | null>(null)
  const locked = computed(() => !ready.value || saving.value || !!pending.value)
  let generation = 0
  let owner = 0
  let journal: ReturnType<typeof createCreationJournal> | null = null
  const stopRejection = onCreationRejection(rejection => {
    const record = pending.value
    if (owner !== rejection.userId || rejection.kind !== 'template'
      || record?.key !== rejection.key || record.attempt !== rejection.attempt) return
    pending.value = null
    terminal.value = null
    error.value = message(rejection.cause, '操作未保存，请检查内容后重新提交。')
  })

  function close() {
    generation++
    ready.value = false
    restoring.value = false
    saving.value = false
    journal = null
  }
  watch(() => identity.value.sessionGeneration, () => {
    close()
    pending.value = null
    terminal.value = null
    error.value = '当前用户已变化，请重新打开后确认操作。'
  }, { flush: 'sync' })
  onBeforeUnmount(() => { close(); stopRejection() })

  async function restore() {
    const previousPending = pending.value
    const rejectionWatcher = captureCreationRejection('template', previousPending)
    close()
    const current = generation
    const session = identity.value.sessionGeneration
    pending.value = null
    terminal.value = null
    error.value = ''
    restoring.value = true
    try {
      const profile = await authApi.getProfile()
      if (generation !== current || session !== identity.value.sessionGeneration) return false
      if (requireTransactionOwner(identity.value).userId !== profile.id) throw Error('无法确认当前用户，请稍后重试。')
      const missedRejection = rejectionWatcher.take(profile.id)
      const nextJournal = createCreationJournal(profile.id, 'template')
      const saved = nextJournal.read()
      owner = profile.id
      journal = nextJournal
      pending.value = saved
      ready.value = true
      if (saved) error.value = pendingMessage
      else if (missedRejection) error.value = message(missedRejection.cause, '操作未保存，请检查内容后重新提交。')
      return true
    } catch (cause) {
      if (generation === current) error.value = message(cause, '无法确认当前用户，已暂停操作，请重新打开后重试。')
      return false
    } finally {
      rejectionWatcher.stop()
      if (generation === current) restoring.value = false
    }
  }

  async function submit(build: () => CreationCommand) {
    if (!ready.value || saving.value || !journal) return 'ignored'
    const current = generation
    const activeJournal = journal
    const activeOwner = owner
    const submittedIdentity = { ...identity.value }
    let sent: PendingCreationWrite | null = null
    let confirmed = false
    saving.value = true
    error.value = ''
    try {
      const profile = await authApi.getProfile()
      if (generation !== current) return 'stale'
      if (profile.id !== activeOwner || identity.value.userId !== activeOwner
        || submittedIdentity.sessionGeneration !== identity.value.sessionGeneration) {
        ready.value = false
        throw Error('当前用户已变化，请重新打开后确认操作。')
      }
      let record = activeJournal.read() || pending.value
      if (!record) {
        const command = build()
        if (command.kind !== 'template') throw Error('待确认操作类型不匹配')
        record = activeJournal.stage(command)
      }
      pending.value = record
      sent = activeJournal.attempt(record)
      pending.value = sent
      terminal.value = null
      if (sent.kind !== 'template') throw Error('待确认操作类型不匹配')
      await templateCommands.apply(submittedIdentity, sent.templateID, sent.payload)
      confirmed = true
      if (!activeJournal.clear(sent)) throw Error('确认记录已变化，请继续使用原操作确认结果。')
      if (generation !== current) return 'stale'
      pending.value = null
      return 'success'
    } catch (cause) {
      let cleanupIssue = ''
      if (sent && !confirmed) {
        try { activeJournal.clearInitialRejection(sent, cause) }
        catch (cleanupError) { cleanupIssue = message(cleanupError, pendingMessage) }
      }
      if (generation !== current) return 'stale'
      if (cleanupIssue) error.value = cleanupIssue
      if (sent && !confirmed) terminal.value = creationConflict(cause)
      if (!error.value) {
        error.value = terminal.value === 'deleted'
          ? '原操作已完成，但原记录已被删除。可结束本次确认；不会重新创建或删除交易。'
          : terminal.value === 'conflict'
            ? '这次确认与已保存操作的内容冲突。请核对已有记录后结束本次确认；不会删除交易。'
            : sent && pending.value && !confirmed ? pendingMessage : message(cause, '操作失败，请重试。')
      }
      return 'error'
    } finally {
      if (generation === current) saving.value = false
    }
  }

  function finishConfirmation() {
    if (!ready.value || saving.value || !terminal.value || !journal || !pending.value) return false
    try {
      if (!journal.clear(pending.value)) throw Error('确认记录已变化，请重新确认结果。')
      pending.value = null
      terminal.value = null
      error.value = ''
      return true
    } catch (cause) {
      error.value = message(cause, '确认记录未能清理，请重试。')
      return false
    }
  }
  return { pending, error, ready, restoring, saving, terminal, locked, restore, close, submit, finishConfirmation }
}

function message(cause: unknown, fallback: string) {
  return (cause as { message?: string } | null)?.message || fallback
}
