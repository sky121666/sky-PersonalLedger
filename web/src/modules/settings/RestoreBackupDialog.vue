<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Upload, RefreshCw, CheckCircle2, AlertTriangle } from '@lucide/vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { useQueryClient } from '@tanstack/vue-query'
import { identityQueries } from '@/modules/identity'
import { cancelRestoreOperation, getRestoreStatus, restoreBackup } from '@/contracts/generated/ledger'
import { ledgerQueryKey, useQueryIdentity, type QueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { readRestoreResult } from '@/platform/http/restoreResult'
import { createRestoreSession, restoreFileWarnings } from './restoreSession'
import { summarizeRestoreFile } from './restoreFileSummary'
import { buttonDangerClass, buttonOutlineClass, fieldsetClass } from '@/design-system/formStyles'
import { uiPrimarySubmit } from '@/design-system/uiClasses'

defineProps<{ returnFocus?: HTMLElement | null }>()
const emit = defineEmits<{ close: [] }>()
const identity = useQueryIdentity()
const client = useQueryClient()
const session = shallowRef<ReturnType<typeof createRestoreSession> | null>(null)
const file = shallowRef<File | null>(null)
const warnings = ref<string[]>([])
const fileSummary = ref<ReturnType<typeof summarizeRestoreFile> | null>(null)
const error = ref('')
const loading = ref(false)
const inspecting = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const busy = computed(() => loading.value || inspecting.value || !!session.value?.busy.value)
const unavailable = computed(() => identity.value.userId === null || !session.value)
const pending = computed(() => session.value?.pending.value)
const result = computed(() => session.value?.result.value)
const confirmation = ref<{ id: string; generation: number } | null>(null)
watch([session, result, busy, () => identity.value.sessionGeneration], () => { confirmation.value = null }, { flush: 'sync' })
function askCancel() {
  if (!busy.value && session.value?.canCancel.value && pending.value) {
    confirmation.value = { id: pending.value.id, generation: identity.value.sessionGeneration }
  }
}
async function confirmCancel() {
  const request = confirmation.value
  const current = session.value
  confirmation.value = null
  if (!request || !current) return
  await current.cancel(request.id, () => current === session.value && request.generation === identity.value.sessionGeneration)
}
const canStart = computed(() => !busy.value && !unavailable.value && !!file.value && !!session.value?.canStart.value)
let initialization = 0
const messages = {
  unknown: '恢复结果尚未确认',
  not_committed: '本次恢复未执行',
  committed_pending: '账本已恢复，附件待恢复',
  completed: '恢复完成',
}
const detail = computed(() => ({
  unknown: '请先核对结果。关闭窗口或刷新页面后，仍可继续核对，不会再次发送恢复。',
  not_committed: '本次操作没有替换账本。排除问题后，可重新选择备份文件。',
  committed_pending: '不要再次恢复同一备份。请先完成服务端附件恢复，再核对结果。',
  completed: '确认下方提示后，刷新页面查看恢复后的数据。',
}[result.value?.state || 'unknown']))

function restoreOutcome(value: unknown, id: string) {
  const result = readRestoreResult(value, id)
  if (!result) throw Error('无法确认恢复响应，请保留原操作并重新核对')
  return result
}

function sameOwner(first: QueryIdentity, second: QueryIdentity) {
  return first.userId !== null && first.userId === second.userId && first.origin === second.origin && first.apiBase === second.apiBase
}

async function initialize() {
  if (busy.value || identity.value.userId === null) return
  const ticket = ++initialization
  loading.value = true; error.value = ''
  file.value = null; warnings.value = []; fileSummary.value = null
  try {
    const owner = { ...identity.value }
    if (owner.userId === null) throw Error('无法确认当前用户')
    const profile = await client.fetchQuery({ ...identityQueries.profile(owner), staleTime: 0 })
    if (ticket !== initialization || !sameOwner(owner, identity.value)) return
    if (!Number.isSafeInteger(profile.id) || profile.id <= 0 || profile.id !== owner.userId ||
      owner.sessionGeneration !== identity.value.sessionGeneration) throw Error('无法确认当前用户')
    const currentOwner = () => {
      const current = identity.value
      if (!sameOwner(current, owner)) throw Error('当前用户尚未确认，请重新打开后核对原恢复')
      return current
    }
    const restored = createRestoreSession(localStorage, `${owner.apiBase}:${profile.id}`, {
      send: async (selected, id) => restoreOutcome((await restoreBackup(
        { file: selected }, { 'X-Restore-Operation-ID': id }, sessionRequestOptions(currentOwner()),
      )).data, id),
      cancel: async id => restoreOutcome((await cancelRestoreOperation(id, sessionRequestOptions(currentOwner()))).data, id),
      check: id => {
        const current = currentOwner()
        return client.fetchQuery({
          queryKey: ledgerQueryKey(current, 'dataTools', 'restoreStatus', { operationId: id }),
          staleTime: 0,
          queryFn: async ({ signal }) => restoreOutcome((await getRestoreStatus(id, sessionRequestOptions(current, signal))).data, id),
        })
      },
    })
    session.value = restored
    if (restored.pending.value) await restored.check()
  } catch { if (ticket === initialization) error.value = '无法读取当前用户或浏览器恢复记录。请重试，尚未发送恢复。' }
  finally { if (ticket === initialization) loading.value = false }
}
onMounted(initialize)
watch(identity, (value, previous) => {
  if (!sameOwner(value, previous)) {
    initialization++
    session.value?.invalidate()
    session.value = null
    file.value = null
    warnings.value = []
    fileSummary.value = null
    error.value = ''
    loading.value = false
    inspecting.value = false
  } else if (value.sessionGeneration !== previous.sessionGeneration) {
    session.value?.requireFreshCheck()
    if (!session.value) { initialization++; loading.value = false }
  }
  if (value.userId !== null && !session.value) void initialize()
}, { flush: 'sync' })
onBeforeUnmount(() => {
  initialization++
  session.value?.invalidate()
})

async function selectFile(event: Event) {
  const selected = (event.target as HTMLInputElement).files?.[0]
  if (!selected || busy.value || unavailable.value || pending.value) return
  const current = session.value
  inspecting.value = true; error.value = ''; file.value = null; warnings.value = []; fileSummary.value = null
  try {
    const parsed = JSON.parse(await selected.text())
    if (current !== session.value) return
    warnings.value = restoreFileWarnings(parsed)
    fileSummary.value = summarizeRestoreFile(parsed)
    file.value = selected
  }
  catch (e) { if (current === session.value) error.value = e instanceof Error && e.message.startsWith('这不是') ? e.message : '无法读取备份文件，请选择完整的 JSON 备份。' }
  finally { if (current === session.value) inspecting.value = false }
}
async function chooseAgain() {
  const current = session.value
  if (!await current?.acknowledge() || current !== session.value) return
  file.value = null; warnings.value = []; error.value = ''; fileSummary.value = null
  if (fileInput.value) fileInput.value.value = ''
}
async function finish() {
  const current = session.value
  if (await current?.acknowledge() && current === session.value) window.location.reload()
}
</script>

<template>
  <AppDialog title="恢复备份" :busy="busy" :return-focus="returnFocus" sheet @close="emit('close')">
    <p class="rounded-xl bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-800 dark:text-amber-200">恢复会覆盖备份所包含的当前账本数据。请先保存当前备份；交易导入请使用单独入口。</p>
    <div v-if="error || session?.error.value" role="alert" class="text-sm text-red-600 dark:text-red-400">{{ error || session?.error.value }}</div>
    <div v-if="!session" class="flex flex-wrap items-center justify-between gap-3 text-sm"><span>{{ loading ? '正在确认恢复环境…' : '恢复环境尚未就绪' }}</span><button v-if="!loading" type="button" :class="buttonOutlineClass" :disabled="identity.userId === null" @click="initialize">重试</button></div>
    <button v-else-if="session.blocked.value && !pending" type="button" :class="buttonOutlineClass" :disabled="busy" @click="initialize">重新读取恢复环境</button>
    <fieldset :disabled="busy || unavailable" :class="fieldsetClass">
      <div class="space-y-4">
        <template v-if="session && pending">
          <section aria-label="恢复结果" aria-live="polite" class="rounded-2xl bg-gray-50 dark:bg-white/5 p-4 space-y-3">
            <div class="flex items-center gap-2 font-semibold"><CheckCircle2 v-if="result?.state === 'completed'" :size="20" class="text-green-600" /><AlertTriangle v-else :size="20" class="text-amber-600" />{{ messages[result?.state || 'unknown'] }}</div>
            <p class="text-sm break-all">{{ pending.filename }}</p>
            <p v-if="confirmation" class="text-sm text-amber-800 dark:text-amber-200">确认终止这次恢复？服务端会拒绝迟到的请求。已经恢复的账本不会撤销。</p>
            <p v-else class="text-sm text-gray-600 dark:text-gray-300">{{ detail }}</p>
            <button v-if="session.canCancel.value && !confirmation" type="button" class="min-h-11 text-sm font-medium underline underline-offset-4" @click="askCancel">终止未送达的恢复</button>
            <p v-for="warning in result?.warnings || []" :key="warning" class="text-sm text-amber-800 dark:text-amber-200">{{ warning }}</p>
          </section>
        </template>
        <template v-else-if="session">
          <input ref="fileInput" type="file" accept=".json,application/json" class="sr-only" tabindex="-1" aria-label="选择备份文件" @change="selectFile" />
          <button type="button" class="w-full rounded-2xl border border-dashed border-gray-300 dark:border-gray-600 px-4 py-6 text-center hover:border-blue-500 focus-visible:outline-2 focus-visible:outline-blue-500" :disabled="busy || session.blocked.value" @click="fileInput?.click()"><Upload :size="24" class="mx-auto mb-2 text-blue-500" /><span class="block break-all text-sm font-medium">{{ file?.name || '选择 JSON 备份文件' }}</span><span v-if="file" class="mt-1 block text-xs text-gray-500 dark:text-gray-400">点击重新选择</span></button>
          <p v-for="warning in warnings" :key="warning" role="note" class="text-sm text-amber-800 dark:text-amber-200">{{ warning }}</p>
          <section v-if="fileSummary" aria-label="本文件包含的数据" class="rounded-2xl bg-gray-50 dark:bg-white/5 p-4 space-y-3">
            <h3 class="text-sm font-semibold">本文件包含的数据</h3>
            <p class="text-xs text-gray-600 dark:text-gray-300">以下按所选文件汇总，最终以恢复校验结果为准。</p>
            <dl v-if="fileSummary.ranges.length" class="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2 text-sm">
              <div v-for="range in fileSummary.ranges" :key="range.key" class="flex flex-wrap justify-between gap-x-3 gap-y-1">
                <dt>{{ range.label }}</dt><dd class="text-gray-600 dark:text-gray-300">{{ range.detail }}</dd>
              </div>
            </dl>
            <p v-else class="text-sm text-amber-800 dark:text-amber-200">尚未识别到具体数据范围，请核对备份来源；是否可恢复以文件校验结果为准。</p>
          </section>
          <p v-if="fileSummary" role="note" class="text-sm text-amber-800 dark:text-amber-200">{{ fileSummary.attachmentNotice }}</p>
          <details v-if="fileSummary" class="text-sm text-gray-600 dark:text-gray-300">
            <summary class="min-h-11 cursor-pointer py-3 font-medium">兼容详情（备份版本 {{ fileSummary.version }}）</summary>
            <ul class="list-disc pl-5 space-y-2">
              <li v-for="notice in fileSummary.compatibility" :key="notice">{{ notice }}</li>
            </ul>
          </details>
        </template>
      </div>
    </fieldset>
    <template #footer>
      <template v-if="confirmation">
        <button type="button" :class="buttonOutlineClass" @click="confirmation = null">返回</button>
        <button type="button" :class="buttonDangerClass" @click="confirmCancel">确认终止</button>
      </template>
      <template v-else>
        <button :class="buttonOutlineClass" :disabled="busy" @click="emit('close')">{{ pending ? '关闭' : '取消' }}</button>
        <button v-if="result?.state === 'completed'" :class="uiPrimarySubmit" :disabled="busy" @click="finish">完成并刷新</button>
        <button v-else-if="result?.state === 'not_committed'" :class="uiPrimarySubmit" :disabled="busy" @click="chooseAgain">重新选择文件</button>
        <button :aria-busy="busy" v-else-if="pending" :class="uiPrimarySubmit" class="flex items-center justify-center gap-2" :disabled="busy" @click="session?.check()"><RefreshCw :size="16" aria-hidden="true" /><span>{{ busy ? '核对中…' : '核对恢复结果' }}</span></button>
        <button :aria-busy="busy" v-else :class="uiPrimarySubmit" :disabled="!canStart" @click="file && session?.start(file)">{{ busy ? '处理中…' : '开始恢复' }}</button>
      </template>
    </template>
  </AppDialog>
</template>
