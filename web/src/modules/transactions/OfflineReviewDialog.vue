<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import dayjs from 'dayjs'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { uiFinanceButton, uiFinancePrimaryButton, uiFinanceSubtleButton, uiFinanceDangerButton, uiFinanceInput, uiFinanceMuted, uiWarningCard } from '@/design-system/uiClasses'
import { currentQueryIdentity } from '@/platform/query'
import type { Transaction } from './api'
import { DamagedReview, offlineReview, ReviewError, reviewLimit, type ReviewBatch, type ReviewRow } from './offlineReview'

const props = defineProps<{ list: Transaction[]; ready: boolean }>()
const emit = defineEmits<{ close: [] }>()
const controller = new AbortController()
const owner = currentQueryIdentity()
type Store = ReturnType<typeof offlineReview>
let store: Store
const batch = shallowRef<ReviewBatch>()
const checked = shallowRef<Awaited<ReturnType<Store['review']>>>()
const selected = ref('')
const active = computed(() => batch.value?.rows.find(r => r.id === selected.value))
const search = ref('')
const input = ref('')
const note = ref('')
const busy = ref(false)
const damaged = ref(false)
const confirming = ref(false)
const discarding = ref(false)
const leaving = ref<'close' | 'back'>()
const dirty = computed(() => {
  const original = active.value?.pending ?? active.value
  return !!original && (input.value !== original.amount.toFixed(2) || note.value !== original.remark)
})
const loaded = ref(false)
const error = ref('')
const message = ref('')
const types = { expense: '支出', income: '收入', transfer: '转账' }
const count = computed(() => batch.value?.rows.filter(r => r.pending).length ?? 0)
function title(r: ReviewRow) {
  return [dayjs(r.date).format('YYYY-MM-DD HH:mm'), types[r.type], r.category, r.account].filter(Boolean).join(' · ')
}
function describe(value: { amount: number; remark: string }) {
  return value.amount.toFixed(2) + ' · ' + (value.remark || '无备注')
}
const results = computed(() => batch.value?.rows.filter(r =>
  [title(r), describe(r), r.pending && describe(r.pending)].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())))
function close() {
  controller.abort()
  emit('close')
}
function leave(to: 'close' | 'back', discard = false) {
  if (busy.value) return
  if (dirty.value && !discard) { leaving.value = to; return }
  leaving.value = undefined
  if (to === 'close') close()
  else select()
}
function storageChanged(e: StorageEvent) {
  if (!e.key || e.key.startsWith('personal-ledger:restoration:') || e.key.startsWith('personal-ledger:restore:')) close()
}
window.addEventListener('storage', storageChanged)
onBeforeUnmount(() => {
  controller.abort()
  window.removeEventListener('storage', storageChanged)
})
async function run(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = message.value = ''
  try { await action() } catch (cause) {
    damaged.value = cause instanceof DamagedReview
    error.value = cause instanceof ReviewError ? cause.message : '操作未确认，请检查网络和本机存储后重新核对。'
  } finally { busy.value = false }
}
void run(async () => {
  store = offlineReview(owner, controller.signal)
  batch.value = await store.load()
  loaded.value = true
})
function retain() {
  const list = props.list
  return run(async () => {
    batch.value = await store.retain(list, () => props.ready && list === props.list)
  })
}
function select(item?: ReviewRow) {
  discarding.value = false
  checked.value = undefined
  selected.value = item?.id ?? ''
  input.value = item ? (item.pending ?? item).amount.toFixed(2) : ''
  note.value = item ? (item.pending ?? item).remark : ''
  message.value = error.value = ''
}
function clear() {
  return run(async () => {
    if (damaged.value) await store.clearDamaged()
    else await store.clear(batch.value!)
    damaged.value = confirming.value = false
    loaded.value = true
    batch.value = undefined
    search.value = ''
    message.value = '已清除此浏览器中的离线明细。'
  })
}
function save() {
  return run(async () => {
    batch.value = await store.save(batch.value!, selected.value, input.value, note.value)
    const destination = leaving.value
    select(active.value)
    leaving.value = undefined
    if (destination === 'close') { close(); return }
    if (destination === 'back') { select(); return }
    message.value = active.value?.pending ? '仅保存在本机，联网后请核对。' : '已恢复原值。'
  })
}
async function compare() {
  checked.value = undefined
  const result = await store.review(batch.value!, selected.value)
  if (!result.resume) { checked.value = result; return result }
  const reason = active.value?.pending?.declined
  batch.value = await result.resume()
  select(active.value)
  message.value = reason === 'attachment' ? '附件暂不可用，修改已保留。请先核对附件。' : '提交被拒绝，修改已保留，请检查金额和备注。'
}
function submit() {
  const send = checked.value?.submit
  if (!send) return
  return run(async () => {
    checked.value = undefined
    const { unlocked, acknowledged } = await send()
    batch.value = unlocked
    const receipt = await compare()
    if (!receipt) return
    if (receipt.matches && receipt.view.revision === acknowledged) {
      batch.value = await receipt.accept()
      select()
      message.value = '已读回确认，线上金额和备注与本机一致。'
    } else if (!receipt.matches) message.value = '未确认写入，请核对线上记录。'
  })
}
function accept() {
  return run(async () => {
    batch.value = await checked.value!.accept()
    select()
    message.value = '本机已采用核对时的线上记录。'
  })
}
</script>

<template>
  <AppDialog title="离线查账" sheet :busy="busy" @close="leave('close')">
    <div class="offline-review" data-fit-visual-viewport>
      <p v-if="error" role="alert" :class="uiWarningCard">{{ error }}</p>
      <p v-if="busy || message" role="status">{{ busy ? '处理中…' : message }}</p>
      <template v-if="leaving">
        <p>本次修改还未保存。</p>
        <button :class="uiFinanceButton" :disabled="busy" @click="save">保存到本机</button>
        <button :class="uiFinanceButton" :disabled="busy" @click="leaving = undefined">继续编辑</button>
        <button :class="uiFinanceDangerButton" :disabled="busy" @click="leave(leaving, true)">放弃修改</button>
      </template>
      <template v-else-if="confirming">
        <p>清除此浏览器中的离线明细及全部本机修改？已发送的请求无法撤回。</p>
        <div class="actions">
          <button :class="uiFinanceButton" :disabled="busy" @click="confirming = false">取消</button>
          <button :class="uiFinanceDangerButton" :disabled="busy" @click="clear">确认清除</button>
        </div>
      </template>
      <template v-else-if="active">
        <strong>{{ title(active) }}</strong>
        <dl class="review-values">
          <div v-if="!checked || checked.view.revision !== active.revision">
            <dt>原值</dt><dd>¥{{ describe(active) }}</dd>
          </div>
          <div v-if="checked">
            <dt>线上</dt>
            <dd><small v-if="title(checked.view) !== title(active)">{{ title(checked.view) }}</small>¥{{ describe(checked.view) }}</dd>
          </div>
          <div v-if="active.pending" class="review-local"><dt>本机</dt><dd>¥{{ describe(active.pending) }}</dd></div>
        </dl>
        <template v-if="checked">
          <p v-if="checked.matches">线上金额和备注已一致，无需再提交。</p>
          <p v-else-if="!checked.submit" role="alert">线上版本已变化。返回可保留本机修改。</p>
          <div v-if="discarding" class="actions">
            <p role="alert">将用刚核对的线上记录替换本机修改。此操作无法撤销，不会改动线上记录。</p>
            <button :class="uiFinanceButton" :disabled="busy" @click="discarding = false">取消</button>
            <button :class="uiFinanceDangerButton" :disabled="busy" @click="accept">确认放弃</button>
          </div>
          <div v-else class="actions">
            <button v-if="checked.submit" :class="uiFinancePrimaryButton" :disabled="busy" @click="submit">确认提交这一笔</button>
            <button v-if="checked.matches" :class="uiFinancePrimaryButton" :disabled="busy" @click="accept">确认一致</button>
            <button v-else :class="uiFinanceSubtleButton" :disabled="busy" @click="discarding = true">放弃本机修改，采用线上记录</button>
          </div>
        </template>
        <template v-else>
          <p v-if="active.pending?.lockedUntil">上次提交结果待确认，请重新核对。</p>
          <form v-else @submit.prevent="save">
            <label>金额<input v-model="input" :class="uiFinanceInput" inputmode="decimal" required :disabled="busy"></label>
            <label>备注<textarea v-model="note" :class="uiFinanceInput" rows="2" :disabled="busy" /></label>
            <button v-if="dirty || !active.pending" :class="uiFinancePrimaryButton" :disabled="busy || !dirty">保存到本机</button>
          </form>
          <button v-if="active.pending && !dirty" :class="uiFinancePrimaryButton" :disabled="busy" @click="run(async () => { await compare() })">核对线上记录</button>
        </template>
        <button v-if="!discarding" :class="uiFinanceSubtleButton" :disabled="busy" @click="leave('back')">返回离线明细</button>
      </template>
      <template v-else-if="batch">
        <p :class="uiFinanceMuted">{{ dayjs(batch.saved).format('YYYY-MM-DD HH:mm') }} 留存 · {{ batch.rows.length }} 笔 · {{ count }} 待核对</p>
        <input v-model="search" type="search" :class="uiFinanceInput" aria-label="搜索离线明细" placeholder="日期、分类、账户、金额或备注">
        <p v-if="!results?.length">没有匹配的离线明细</p>
        <button v-for="item in results" :key="item.id" class="local-row" :disabled="!item.editable || busy" @click="select(item)">
          <small :class="uiFinanceMuted">{{ title(item) }}</small>
          <span>{{ describe(item.pending ?? item) }}</span>
          <strong v-if="item.pending">待核对</strong><small v-else-if="!item.editable">只读</small>
          <span v-else class="sr-only">修改金额和备注</span>
        </button>
      </template>
      <template v-else-if="loaded">
        <p v-if="!props.ready || !list.length">请联网加载明细后再保留。</p>
        <p v-else>在此浏览器保留当前已加载的前 {{ Math.min(list.length, reviewLimit) }} 笔，含金额和备注，不含附件。共用设备请谨慎。</p>
        <p :class="uiFinanceMuted">登录期间可离线查询、修改普通收支。联网后逐笔核对，不会自动提交。</p>
        <button :class="uiFinancePrimaryButton" :disabled="busy || !props.ready || !list.length" @click="retain">保留当前明细</button>
      </template>
    </div>
    <template v-if="(batch || damaged) && !active && !confirming" #footer>
      <button :class="uiFinanceDangerButton" :disabled="busy" @click="confirming = true">清除离线明细</button>
    </template>
  </AppDialog>
</template>

<style scoped>
.offline-review, form, label, .local-row { display: grid; gap: 10px; min-width: 0; overflow-wrap: anywhere; }
.offline-review { grid-template-columns: minmax(0, 1fr); }
.local-row { padding: 10px 0; text-align: left; gap: 4px; border-bottom: 1px solid var(--fp-border); white-space: pre-wrap; }
.local-row:enabled { cursor: pointer; }
.local-row strong { color: var(--fp-blue); }
.review-values { display: grid; gap: 2px; font-variant-numeric: tabular-nums; }
.review-values > div { display: grid; grid-template-columns: 3em minmax(0, 1fr); padding: 10px 12px; background: var(--ledger-surface-subtle); }
.review-values > div:first-child { border-start-start-radius: 12px; border-start-end-radius: 12px; }
.review-values > div:last-child { border-end-start-radius: 12px; border-end-end-radius: 12px; }
.review-values dt, .review-values small { color: var(--ledger-text-secondary); }
.review-values dd { white-space: pre-wrap; }
.review-values small { display: block; }
.review-values > .review-local { background: var(--ledger-selection); font-weight: 600; }
.actions { display: grid; gap: 8px; }
.offline-review button { min-height: 44px; white-space: normal; }
.offline-review :is(input, textarea) { width: 100%; min-width: 0; font-size: 1rem; }
.offline-review textarea { height: auto; }
</style>
