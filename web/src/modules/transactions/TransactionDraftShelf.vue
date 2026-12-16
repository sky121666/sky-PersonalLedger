<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { FilePenLine } from '@lucide/vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { useQueryIdentity } from '@/platform/query'
import { toast } from '@/composables/useToast'
import { offlineChanged, type OfflineEntry } from './offlineQueue'
import { useOfflineShelf } from './offlineShelf'
import { useAuthStore } from '@/stores/auth'
import { createDraftRepository } from './drafts'
import { draftsChangedEvent, notifyDraftsChanged } from './useTransactionDraft'

const emit = defineEmits<{ resume: [targetId: string | null] }>()
const auth = useAuthStore()
const identity = useQueryIdentity()
const { queued, syncing, problem, needsReview, label, retryable, online, refresh: sync } = useOfflineShelf()
const entries = ref<{ targetId: string | null; title: string; context: string }[]>([])
const issue = ref('')
const opened = ref(false)
const trigger = ref<HTMLElement | null>(null)
let request = 0
let disposed = false
let ownerGeneration = -1
let repository: ReturnType<typeof createDraftRepository> | null = null
let timer: ReturnType<typeof setTimeout> | undefined

async function refresh() {
  const ticket = ++request, generation = auth.sessionGeneration
  try {
    if (!repository || ownerGeneration !== generation) {
      const profile = { id: identity.value.userId }
      if (!profile.id || !auth.isLoggedIn) return
      if (disposed || ticket !== request || generation !== auth.sessionGeneration) return
      repository = createDraftRepository(profile.id, undefined, identity.value.apiBase)
      ownerGeneration = generation
    }
    const ownerRepository = repository
    const pending = await ownerRepository.journal.read()
    const drafts = await ownerRepository.list()
    if (disposed || ticket !== request || generation !== auth.sessionGeneration) return
    entries.value = drafts.filter(draft => !(pending && draft.targetId === null)).map(draft => ({
      targetId: draft.targetId,
      title: draft.targetId ? '编辑交易草稿' : '新记账草稿',
      context: [draft.form.amount ? `¥${draft.form.amount}` : '尚未填写金额', draft.form.remark].filter(Boolean).join(' · '),
    }))
    if (pending) entries.value.unshift({
      targetId: null, title: '待确认的记账', context: `¥${pending.payload.amount} · 继续核对原请求`,
    })
    issue.value = ''
  } catch { if (!disposed && ticket === request && generation === auth.sessionGeneration) issue.value = '本地记账草稿暂不可用' }
}
function scheduleRefresh() {
  clearTimeout(timer)
  timer = setTimeout(() => { void refresh() }, 150)
}
watch(identity, () => {
  request++
  repository = null
  entries.value = []
  issue.value = ''
  opened.value = false
  if (auth.isLoggedIn) void refresh()
}, { flush: 'sync' })
async function recover(item: OfflineEntry) {
  const owner = identity.value
  if (!owner.userId || !auth.isLoggedIn) return
  try {
    await createDraftRepository(owner.userId, undefined, owner.apiBase).recoverRejected(owner, item)
    window.dispatchEvent(new Event(offlineChanged))
    notifyDraftsChanged()
    if (!disposed && identity.value === owner) resume(null)
  } catch (error) {
    if (!disposed && identity.value === owner) toast.error((error as Error).message)
  }
}
function resume(targetId: string | null) {
  opened.value = false
  emit('resume', targetId)
}
onMounted(() => {
  void refresh()
  window.addEventListener(draftsChangedEvent, scheduleRefresh)
  window.addEventListener('focus', scheduleRefresh)
})
onBeforeUnmount(() => {
  disposed = true
  clearTimeout(timer)
  window.removeEventListener(draftsChangedEvent, scheduleRefresh)
  window.removeEventListener('focus', scheduleRefresh)
})
</script>

<template>
  <div v-if="entries.length || issue || queued.length || problem" class="transaction-draft-shelf" role="status">
    <FilePenLine :size="16" aria-hidden="true" />
    <span v-if="queued.length">{{ queued.length }} 笔{{ syncing ? '同步中' : needsReview ? '待核对' : '待同步' }}{{ problem ? ' · ' + problem : '' }}</span>
    <span v-else>{{ issue || problem || `有 ${entries.length} 份未完成的记账` }}</span>
    <button v-if="(issue || problem) && !queued.length" type="button" @click="refresh(); sync()">重试读取草稿</button>
    <button v-else ref="trigger" type="button" aria-haspopup="dialog" @click="opened = true">{{ queued.length ? '查看' : '继续记账' }}</button>
  </div>
  <AppDialog v-if="opened" :title="queued.length ? '待同步与草稿' : '记账草稿'" :return-focus="trigger" sheet @close="opened = false">
    <p v-if="problem || issue" role="alert" class="text-sm text-secondary">{{ problem || issue }}</p>
    <div v-for="item in queued" :key="item.key" class="flex items-center gap-2 border-b border-current/10 py-3">
      <div class="min-w-0 flex-1 break-all text-sm">
        <strong>{{ { expense: '支出', income: '收入', transfer: '转账' }[item.payload.type] }} ¥{{ item.payload.amount.toFixed(2) }}</strong>
        <p class="text-xs text-secondary">{{ new Date(item.payload.transaction_date).toLocaleString() }} · {{ item.payload.remark }}</p>
        <p role="status">{{ label(item) }}</p>
      </div>
      <button v-if="item.state === 'rejected' && retryable(item)" type="button" :disabled="syncing"
        class="min-h-11 text-sm text-primary" @click="recover(item)">转为草稿</button>
      <button v-if="retryable(item)" type="button" :disabled="syncing || !online"
        class="min-h-11 shrink-0 text-sm text-primary disabled:opacity-50" @click="sync(item)">
        {{ item.review && item.state === 'waiting' ? '确认补传' : '重试' }}
      </button>
    </div>
    <p v-if="!queued.length && !entries.length && !problem && !issue" role="status">没有待同步记录或草稿</p>
    <p v-if="entries.length" class="mb-3 text-sm text-gray-500 dark:text-gray-400">这里是仅保存在此浏览器中的未保存更改。待确认的记账将继续核对原请求。</p>
    <div class="divide-y divide-gray-100 dark:divide-white/10">
      <button v-for="entry in entries" :key="entry.targetId || 'new'" type="button"
        class="flex min-h-16 w-full flex-col justify-center gap-1 py-3 text-left"
        :aria-label="`恢复${entry.title}`" @click="resume(entry.targetId)">
        <strong class="text-sm">{{ entry.title }}</strong>
        <span class="max-w-full break-all text-xs text-gray-500 dark:text-gray-400">{{ entry.context }}</span>
      </button>
    </div>
  </AppDialog>
</template>

<style scoped>
.transaction-draft-shelf { display: flex; align-items: center; gap: 8px; max-width: 768px; margin: 12px auto 0; padding: 8px 16px; color: var(--fp-secondary); font-size: 12px; }
.transaction-draft-shelf > svg { flex: none; }
.transaction-draft-shelf > span { flex: 1; }
.transaction-draft-shelf > button { min-height: 44px; color: var(--fp-blue); }
@media (max-width:767px) { .transaction-draft-shelf { margin-top: 0; } }
</style>
