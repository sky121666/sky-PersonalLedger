<script setup lang="ts">
import { nextTick, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch } from 'vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { useQueryIdentity } from '@/platform/query'
import { managePass, sameViewer, viewReport, type SharedReport } from './reportPass'
import type { ReportTarget } from './reportAccess'

const props = defineProps<{ target?: ReportTarget; trigger?: HTMLElement }>()
const emit = defineEmits<{ close: [] }>()
const session = useQueryIdentity()
const identity = session.value
const target = props.target && { ...props.target }
const input = ref<HTMLInputElement>()
const heading = ref<HTMLElement>()
const report = shallowRef<SharedReport>()
const issued = shallowRef<{ pass: string; expires: number }>()
const message = ref('')
const error = ref('')
const busy = ref(false)
const controller = new AbortController()
const { signal } = controller
let timer: ReturnType<typeof setTimeout> | undefined
const money = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function discard() {
  controller.abort()
  clearTimeout(timer)
  if (input.value) input.value.value = ''
  report.value = issued.value = undefined
  message.value = error.value = ''
}
function close() {
  discard()
  emit('close')
}
function active() {
  if (signal.aborted) return false
  if (!document.hidden && sameViewer(identity, !!target)) return true
  close()
  return false
}
watch(session, close, { flush: 'sync' })
onMounted(() => {
  document.addEventListener('visibilitychange', active, { signal })
  window.addEventListener('pagehide', close, { signal })
  active()
})
onDeactivated(close)
onBeforeUnmount(discard)

function expire() {
  issued.value = undefined
  message.value = '查看码已过期'
}
async function submit(revoke = false) {
  if (busy.value || !active()) return
  busy.value = true
  message.value = error.value = ''
  clearTimeout(timer)
  issued.value = undefined
  try {
    if (target) {
      const result = await managePass(identity, signal, target, revoke)
      if (!active()) return
      if (result) {
        issued.value = result
        timer = setTimeout(expire, Math.min(600000, result.expires - Date.now()))
        message.value = '已生成一次性查看码'
      } else message.value = '该成员的查看码已作废'
    } else {
      const pass = input.value?.value.trim() || ''
      if (input.value) input.value.value = ''
      const result = await viewReport(identity, signal, pass)
      if (!active()) return
      report.value = result
      await nextTick()
      heading.value?.focus()
    }
  } catch {
    if (active()) error.value = target ? '操作结果未确认，可手动作废查看码' : '请核对查看码和账本地址'
  } finally {
    busy.value = false
  }
}

async function copy() {
  const current = issued.value
  if (!current || busy.value || !active()) return
  if (current.expires <= Date.now()) return expire()
  busy.value = true
  error.value = ''
  try {
    await navigator.clipboard.writeText(current.pass)
    if (active() && issued.value === current) message.value = '已复制查看码'
  } catch {
    if (active() && issued.value === current) error.value = '复制失败，请检查剪贴板权限'
  } finally { busy.value = false }
}
</script>

<template>
  <AppDialog :title="target ? '分享月报' : '查看成员月报'" :return-focus="trigger" sheet
    :initial-focus="target ? undefined : '#report-pass'" @close="close">
    <div class="space-y-4 min-w-0 [overflow-wrap:anywhere]">
      <template v-if="target">
        <h3 class="font-semibold">{{ target.name }} · {{ target.month }}</h3>
        <p>仅分享分类支出汇总。持码者可在 10 分钟内查看一次。</p>
        <p class="text-sm">生成后，该成员之前的查看码即作废。</p>
        <template v-if="issued">
          <code class="block font-mono select-text" dir="ltr">{{ issued.pass }}</code>
          <p>{{ new Date(issued.expires).toLocaleTimeString('zh-CN') }} 失效</p>
          <button type="button" class="finance-button is-primary w-full" :disabled="busy" @click="copy">复制查看码</button>
        </template>
        <div class="flex flex-wrap gap-2">
          <button type="button" class="finance-button" :class="{ 'is-primary': !issued }" :disabled="busy" @click="submit()">{{ issued ? '重新生成' : '生成查看码' }}</button>
          <button type="button" class="finance-button is-subtle" :disabled="busy" @click="submit(true)">作废查看码</button>
        </div>
      </template>
      <template v-else-if="report">
        <h3 ref="heading" tabindex="-1" class="font-semibold">{{ report.name }} · {{ report.month }}</h3>
        <p class="font-nums text-xl">支出 ¥{{ money.format(report.expense_total) }}</p>
        <ul class="space-y-3">
          <li v-for="(item, index) in report.categories" :key="index">
            <div class="flex flex-wrap justify-between gap-1">
              <span>{{ item.name }}</span><span class="font-nums">¥{{ money.format(item.amount) }}</span>
            </div>
            <meter class="block w-full" :aria-label="item.name + '支出占比'" :max="report.expense_total || 1" :value="item.amount" />
          </li>
        </ul>
        <p v-if="!report.categories.length">本月暂无分类支出</p>
      </template>
      <template v-else>
        <p class="text-sm">请核对账本地址。查看码仅用一次，切到后台即关闭。</p>
        <bdi dir="ltr" class="block font-mono">{{ identity.origin }}</bdi>
        <label class="block" for="report-pass">一次性查看码</label>
        <input id="report-pass" ref="input" type="password" class="finance-input w-full min-w-0" autocomplete="off"
          :disabled="busy" autocapitalize="none" spellcheck="false" @keydown.enter.prevent="submit()" />
        <button type="button" class="finance-button is-primary w-full" :disabled="busy" @click="submit()">查看月报</button>
      </template>
      <p role="status" class="empty:hidden">{{ busy ? '处理中…' : message }}</p>
      <p v-if="error" role="alert" class="text-(--ledger-error-text)">{{ error }}</p>
    </div>
  </AppDialog>
</template>
