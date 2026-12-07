<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { FilePenLine } from '@lucide/vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { authApi } from '@/modules/identity'
import { useAuthStore } from '@/stores/auth'
import { createDraftRepository } from './drafts'
import { draftsChangedEvent } from './useTransactionDraft'

const emit = defineEmits<{ resume: [targetId: string | null] }>()
const auth = useAuthStore()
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
      const profile = await authApi.getProfile()
      if (disposed || ticket !== request || generation !== auth.sessionGeneration) return
      repository = createDraftRepository(profile.id)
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
watch(() => auth.sessionGeneration, () => {
  request++
  repository = null
  entries.value = []
  issue.value = ''
  opened.value = false
  if (auth.isLoggedIn) void refresh()
})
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
  <div v-if="entries.length || issue" class="transaction-draft-shelf" role="status">
    <FilePenLine :size="16" aria-hidden="true" />
    <span>{{ issue || `有 ${entries.length} 份未完成的记账` }}</span>
    <button v-if="issue" type="button" @click="refresh">重试读取草稿</button>
    <button v-else ref="trigger" type="button" aria-haspopup="dialog" @click="opened = true">继续记账</button>
  </div>
  <AppDialog v-if="opened" title="记账草稿" :return-focus="trigger" sheet @close="opened = false">
    <p class="mb-3 text-sm text-gray-500 dark:text-gray-400">这里是仅保存在此浏览器中的未保存更改。待确认的记账将继续核对原请求。</p>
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
