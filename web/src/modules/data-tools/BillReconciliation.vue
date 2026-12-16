<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { uiCyanButton, uiMutedButton, uiErrorText } from '@/design-system/uiClasses'
import { formatMoney } from '@/shared/formatMoney'
import { pageSize, type BillResult, type BillRow, type Decision, type ReconciliationPage, type ReconciliationRequest } from './reconciliationApi'

const props = defineProps<{
  preview: BillResult
  read: (id: string, offset: number, signal: AbortSignal) => Promise<ReconciliationPage>
  submit: (id: string, request: ReconciliationRequest) => Promise<BillResult>
}>()
const emit = defineEmits<{ back: [reload: boolean]; busy: [value: boolean]; done: [result: BillResult] }>()
const title = ref<HTMLElement>()
const page = shallowRef<ReconciliationPage>()
const loading = ref(false)
const writing = ref(false)
const confirming = ref(false)
const error = ref('')
const uncertain = ref(false)
const decisions = ref(new Map<number, Decision>())
const reviewed = new Map<number, number>()
const controller = new AbortController()
const labels = { review: '疑似重复', different: '金额不同', new: '新记录', duplicate: '已重复，自动跳过', invalid: '无效' }
const links = computed(() => {
  const used = new Map<string, number>()
  for (const choice of decisions.value.values()) {
    if (choice.action === 'link') used.set(choice.transaction_id, choice.row)
  }
  return used
})
const pending = computed(() => {
  let count = page.value?.review_rows ?? 0
  for (const row of reviewed.values()) if (decisions.value.has(row)) count--
  return count
})
const skipped = computed(() => Array.from(decisions.value.values()).filter(item => item.action === 'skip').length)
const created = computed(() => page.value
  ? page.value.new_rows + page.value.review_rows - pending.value - skipped.value - links.value.size
  : 0)
const ready = computed(() => page.value && !loading.value && !writing.value && !error.value
  && !page.value.invalid_rows && pending.value === 0 && created.value >= 0)

function focusTitle() {
  void nextTick(() => title.value?.focus())
}
function isMoney(value: number) {
  if (typeof value !== 'number' || !/^\d+(\.\d{1,2})?$/.test(String(value))) return false
  const [whole, fraction = ''] = String(value).split('.')
  return Number.isSafeInteger(Number(whole + fraction.padEnd(2, '0')))
}
function needsReview(row: BillRow) {
  return row.state === 'review' || row.state === 'different'
}
function validPage(data: ReconciliationPage, offset: number) {
  const counts = [data.review_rows, data.new_rows, data.duplicate_rows, data.invalid_rows]
  return data.id === props.preview.id && typeof data.revision === 'string' && data.revision.trim()
    && data.offset === offset && data.total === props.preview.total_rows && data.total > offset
    && counts.every(count => Number.isSafeInteger(count) && count >= 0)
    && counts.reduce((a, b) => a + b, 0) === data.total
    && Array.isArray(data.rows) && data.rows.length === Math.min(pageSize, data.total - offset)
    && new Set(data.rows.map(row => row.row)).size === data.rows.length
    && (!page.value || (data.review_rows === page.value.review_rows && data.new_rows === page.value.new_rows
      && data.duplicate_rows === page.value.duplicate_rows && data.invalid_rows === page.value.invalid_rows))
    && data.rows.every((row, index) => Number.isSafeInteger(row.row) && row.row > 0
      && Object.prototype.hasOwnProperty.call(labels, row.state) && needsReview(row) === (offset + index < data.review_rows)
      && isMoney(row.amount) && (row.state === 'invalid' || (row.amount > 0 && row.account && row.transaction_date
        && ['expense', 'income'].includes(row.type)))
      && Array.isArray(row.matches) && (!needsReview(row) || row.matches.length > 0)
      && row.matches.every(match => typeof match.id === 'string' && match.id.trim()
        && isMoney(match.amount) && typeof match.linkable === 'boolean'
        && (!match.linkable || (row.state === 'review' && match.amount === row.amount && match.account === row.account))))
}
function fail(reason: unknown, submitted = false) {
  const status = (reason as { status?: number })?.status
  uncertain.value = submitted && status !== 409 && status !== 400 && status !== 422
  error.value = status === 404 || status === 405 || status === 501
    ? '未找到对账服务或批次，请检查批次并升级服务端。'
    : status === 409 ? '账本或批次已变化，请重新核对。'
      : uncertain.value ? '提交结果未确认，请重新读取批次状态。'
        : submitted ? '提交未通过校验，请重新核对。' : '对账数据读取失败，请重新核对。'
  page.value = undefined
  decisions.value.clear()
  reviewed.clear()
  confirming.value = false
  focusTitle()
}
async function load(offset: number) {
  if (loading.value || writing.value || uncertain.value || controller.signal.aborted) return
  loading.value = true
  error.value = ''
  try {
    const data = await props.read(props.preview.id, offset, controller.signal)
    if (controller.signal.aborted) return
    if (page.value && data.revision !== page.value.revision) return fail({ status: 409 })
    if (!validPage(data, offset)) return fail(null)
    data.rows.forEach((row, index) => {
      if (needsReview(row)) reviewed.set(offset + index, row.row)
    })
    if (new Set(reviewed.values()).size !== reviewed.size) return fail(null)
    page.value = data
    focusTitle()
  } catch (reason) {
    if (!controller.signal.aborted) fail(reason)
  } finally {
    loading.value = false
  }
}
function choose(row: BillRow, action: Decision['action'], id?: string) {
  if (loading.value || writing.value || confirming.value) return
  if (action === 'link') {
    if (!id || links.value.has(id) || !row.matches.some(match => match.id === id && match.linkable)) return
    decisions.value.set(row.row, { row: row.row, action, transaction_id: id })
  } else if (row.state === 'new' && action === 'create') {
    decisions.value.delete(row.row)
  } else {
    decisions.value.set(row.row, { row: row.row, action })
  }
}
function nextPending() {
  for (let i = 0; i < (page.value?.review_rows ?? 0); i++) {
    if (!decisions.value.has(reviewed.get(i) ?? -1)) {
      const offset = Math.floor(i / pageSize) * pageSize
      if (offset !== page.value?.offset) void load(offset)
      else title.value?.parentElement?.querySelector<HTMLInputElement>('[data-pending] input:enabled')?.focus()
      return
    }
  }
}
async function commit() {
  if (!ready.value || !confirming.value || !page.value || controller.signal.aborted) return
  writing.value = true
  emit('busy', true)
  try {
    const result = await props.submit(props.preview.id, {
      revision: page.value.revision, decisions: Array.from(decisions.value.values()),
    })
    if (controller.signal.aborted) return
    if (result.id !== props.preview.id || result.status !== 'committed' || result.format !== props.preview.format
      || result.created_rows !== created.value || (result.linked_rows ?? 0) !== links.value.size
      || (result.skipped_rows ?? 0) !== skipped.value || result.duplicate_rows !== page.value.duplicate_rows
      || result.total_rows !== page.value.total || result.invalid_rows !== 0 || !Array.isArray(result.rows)) {
      return fail(null, true)
    }
    emit('done', result)
  } catch (reason) {
    if (!controller.signal.aborted) fail(reason, true)
  } finally {
    if (!controller.signal.aborted) {
      writing.value = false
      emit('busy', false)
    }
  }
}
onMounted(() => load(0))
onBeforeUnmount(() => controller.abort())
</script>

<template>
  <section class="bill space-y-3 text-sm" :aria-busy="loading || writing">
    <h3 ref="title" tabindex="-1" class="font-semibold text-base">{{ confirming ? '确认对账结果' : '逐笔对账' }} · {{ preview.filename }}</h3>
    <p v-if="loading" role="status">正在对账…</p>
    <template v-else-if="error">
      <p role="alert" :class="uiErrorText">{{ error }}</p>
      <button v-if="!uncertain" type="button" :class="uiCyanButton" @click="load(0)">重新核对</button>
    </template>
    <template v-else-if="page">
      <template v-if="confirming">
        <p>共 {{ page.total }} 条 · 新增 {{ created }} · 关联 {{ links.size }} · 跳过 {{ skipped }} · 重复 {{ page.duplicate_rows }}</p>
        <p>仅新增交易会改变余额。关联会保留原记录，跳过仅本批有效。</p>
        <div class="actions">
          <button type="button" :class="uiMutedButton" :disabled="writing" @click="confirming = false; focusTitle()">返回修改</button>
          <button type="button" :class="uiCyanButton" :disabled="!ready" @click="commit">{{ writing ? '提交中…' : '确认提交' }}</button>
        </div>
      </template>
      <template v-else>
        <p role="status" class="totals">
          <span v-if="pending">待处理 {{ pending }}</span>
          <span v-if="created > 0">将新增 {{ created }}</span>
          <span v-if="links.size">将关联 {{ links.size }}</span>
          <span v-if="skipped">将跳过 {{ skipped }}</span>
          <span v-if="page.duplicate_rows">重复 {{ page.duplicate_rows }}</span>
        </p>
        <p v-if="page.invalid_rows" :class="uiErrorText">有 {{ page.invalid_rows }} 条无效记录，请修正文件后重新导入。</p>
        <fieldset v-for="row in page.rows" :key="row.row" :data-pending="needsReview(row) && !decisions.has(row.row) ? '' : undefined">
          <legend>第 {{ row.row }} 行 · {{ labels[row.state] }} · {{ row.type === 'income' ? '收入' : row.type === 'expense' ? '支出' : row.type }} <strong>{{ formatMoney(row.amount) }}</strong></legend>
          <p>{{ row.account }} · {{ row.transaction_date }} {{ row.remark }}</p>
          <template v-if="needsReview(row)">
            <label v-for="match in row.matches" :key="match.id" class="match">
              <input v-if="match.linkable" type="radio" :name="'bill-' + row.row"
                :checked="links.get(match.id) === row.row" :disabled="links.has(match.id) && links.get(match.id) !== row.row"
                @change="choose(row, 'link', match.id)" />
              <span>{{ !match.linkable ? '不可关联' : links.has(match.id) && links.get(match.id) !== row.row ? '已选于第 ' + links.get(match.id) + ' 行' : '关联已有' }}
                · <strong>{{ formatMoney(match.amount) }}</strong> · {{ match.account }}
                <span class="block">{{ match.transaction_date }} {{ match.remark }}</span>
              </span>
            </label>
          </template>
          <div v-if="needsReview(row) || row.state === 'new'" class="actions">
            <label><input type="radio" :name="'bill-' + row.row" :checked="decisions.get(row.row)?.action === 'create' || (row.state === 'new' && !decisions.has(row.row))" @change="choose(row, 'create')" />{{ row.state === 'new' ? '新增' : '另记一笔' }}</label>
            <label><input type="radio" :name="'bill-' + row.row" :checked="decisions.get(row.row)?.action === 'skip'" @change="choose(row, 'skip')" />本次跳过</label>
          </div>
        </fieldset>
        <nav v-if="page.total > pageSize" class="actions" aria-label="对账分页">
          <button v-if="page.offset" type="button" :class="uiMutedButton" @click="load(page.offset - pageSize)">上一页</button>
          <span>{{ page.offset + 1 }}–{{ page.offset + page.rows.length }} / {{ page.total }}</span>
          <button v-if="page.offset + pageSize < page.total" type="button" :class="uiMutedButton" @click="load(page.offset + pageSize)">下一页</button>
        </nav>
      </template>
    </template>
    <div v-if="!confirming" class="actions">
      <button type="button" :class="uiMutedButton" @click="emit('back', uncertain)">{{ uncertain ? '重新读取批次' : decisions.size ? '放弃选择并返回预览' : '返回预览' }}</button>
      <template v-if="page && !loading && !error">
        <button v-if="pending" type="button" :class="uiCyanButton" @click="nextPending">继续处理 {{ pending }} 条</button>
        <button v-else type="button" :class="uiCyanButton" :disabled="!ready" @click="confirming = true; focusTitle()">核对提交明细</button>
      </template>
    </div>
  </section>
</template>

<style scoped>
.bill { overflow-wrap:anywhere; font-variant-numeric:tabular-nums; }
.totals { display:flex; flex-wrap:wrap; gap:.25rem 1rem; color:var(--ledger-text-secondary); }
fieldset { min-inline-size:0; max-inline-size:100%; border-bottom:1px solid var(--fp-line); padding-bottom:.5rem; }
legend { max-width:100%; font-weight:600; }
.actions, label { display:flex; align-items:center; gap:.5rem; }
.actions { flex-wrap:wrap; justify-content:space-between; }
.bill > div.actions { gap:12px; }
.bill > div.actions button { flex:1 0 auto; }
.actions label { flex:1 1 7rem; }
label, button { min-height:44px; max-width:100%; cursor:pointer; }
button { white-space:normal; }
.match span { min-width:0; }
input { flex:none; width:1.125rem; height:1.125rem; accent-color:var(--ledger-action); }
.match { background:var(--ledger-surface-subtle); margin-top:.5rem; border-radius:.75rem; padding:.5rem; }
.match:has(:checked) { background:var(--ledger-action-subtle); box-shadow:inset 0 0 0 1px var(--ledger-action); }
.match:not(:has(input)), .match:has(:disabled) { cursor:default; color:var(--ledger-text-secondary); }
label:has(:focus-visible), button:focus-visible { outline:2px solid currentColor; outline-offset:2px; }
</style>
