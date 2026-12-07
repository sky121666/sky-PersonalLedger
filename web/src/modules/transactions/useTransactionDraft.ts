import { onBeforeUnmount, onMounted, ref } from 'vue'
import { createDraftRepository, type DraftContent } from './drafts'
import type { CreateTransactionParams } from './api'
import type { PendingTransactionWrite } from './transactionWriteJournal'

export const draftsChangedEvent = 'ledger-transaction-drafts-changed'
export function notifyDraftsChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(draftsChangedEvent))
}

export function useTransactionDraft() {
  const issue = ref('')
  const saving = ref(false)
  const saved = ref(false)
  let active: ReturnType<typeof attach> | null = null
  const sessions = new Set<ReturnType<typeof attach>>()

  function attach(repository: ReturnType<typeof createDraftRepository>, targetId: string | null, revision: string | null) {
    let queue = Promise.resolve()
    let failure: unknown
    let pending = 0
    const session = {
      save(content: DraftContent) {
        pending++
        if (active === session) { saving.value = true; saved.value = false }
        const task = queue.then(async () => {
          if (failure) throw failure
          const record = await repository.save(targetId, revision, content)
          revision = record.revision
        })
        queue = task.catch(error => {
          failure = error
          if (active === session) issue.value = (error as Error).message
        }).finally(() => {
          pending--
          if (active === session) {
            saving.value = pending > 0
            saved.value = !pending && !failure
          }
          if (!pending && active !== session) sessions.delete(session)
          notifyDraftsChanged()
        })
        return task
      },
      async flush() { await queue; if (failure) throw failure },
      async stage(payload: CreateTransactionParams) {
        await session.flush()
        return repository.journal.stage(payload, revision)
      },
      hasDraft: () => revision !== null || pending > 0,
      async clear() {
        await queue
        await repository.remove(targetId, revision)
        revision = null
        failure = undefined
        if (active === session) { saved.value = false; issue.value = '' }
        notifyDraftsChanged()
      },
      async discard() {
        await queue
        await repository.discard(targetId, revision)
        revision = null
        failure = undefined
        if (active === session) { saved.value = false; issue.value = '' }
        notifyDraftsChanged()
      },
      async finishConfirmation(record: PendingTransactionWrite) {
        await queue
        const result = await repository.journal.finish(record)
        if (!result.completed) throw Error('另一轮确认正在进行，请重新打开后核对')
        revision = result.draft?.revision || null
        failure = undefined
        if (active === session) { saved.value = !!revision; issue.value = '' }
        notifyDraftsChanged()
        return result.draft
      },
      async retry(content: DraftContent) {
        await queue
        failure = undefined
        if (active === session) issue.value = ''
        return session.save(content)
      },
      unsettled: () => pending > 0 || !!failure,
    }
    active = session
    sessions.add(session)
    issue.value = ''
    saving.value = false
    saved.value = !!revision
    return session
  }
  function detach() {
    if (active && !active.unsettled()) sessions.delete(active)
    active = null; issue.value = ''; saving.value = false; saved.value = false
  }
  function beforeUnload(event: BeforeUnloadEvent) {
    if (![...sessions].some(session => session.unsettled())) return
    event.preventDefault()
    event.returnValue = ''
  }
  onMounted(() => window.addEventListener('beforeunload', beforeUnload))
  onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload))
  return { attach, detach, issue, saving, saved }
}
