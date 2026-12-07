<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import type { NetWorthCandidate, NetWorthDecision, NetWorthDecisionPayload, NetWorthSnapshot } from './api'
import { executeNetWorthConfirmation, reconcileNetWorthConfirmation } from './commands'
import { obsoleteNetWorthDecision } from './reconciliation'
import { createNetWorthDecisionJournal, type PendingNetWorthDecision } from './decisionJournal'
import { useQueryIdentity } from '@/platform/query'
import { formatMoney as money } from '@/shared/formatMoney'
import { uiFinanceButton, uiFinancePrimaryButton } from '@/design-system/uiClasses'
import { retryWithFocus } from '@/design-system/retryFocus'

const props = defineProps<{ snapshot: NetWorthSnapshot; loading: boolean; refreshError: string; returnFocus?: HTMLElement | null; fallbackFocus?: HTMLElement | null }>()
const emit = defineEmits<{ close: []; refresh: [event: Event, destination: HTMLElement | null]; saved: [value: NetWorthSnapshot] }>()
const reviewRegion = ref<HTMLElement | null>(null)
const key = (item: { source_type: string; source_id: string }) => `${item.source_type}:${item.source_id}`
const selectedKey = ref('')
const choice = ref<NetWorthDecision | ''>('')
const targetKey = ref('')
const acknowledged = ref(false)
const busy = ref(false)
const error = ref('')
const stale = ref(false)
const pendingRecord = ref<PendingNetWorthDecision | null>(null)
const pendingRequest = computed(() => pendingRecord.value?.payload ?? null)
const reconciliationAcknowledged = ref(false)
const obsoleteReason = computed(() => pendingRequest.value ? obsoleteNetWorthDecision(pendingRequest.value, props.snapshot) : '')
const identity = useQueryIdentity()
const journalError = ref('')
const journalRecoveryVisible = ref(false)
function readPending() {
  try {
    const next = identity.value.userId === null ? null : createNetWorthDecisionJournal(identity.value).read()
    if (JSON.stringify(pendingRecord.value) !== JSON.stringify(next)) reconciliationAcknowledged.value = false
    pendingRecord.value = next
    journalError.value = ''
  } catch (failure) {
    journalError.value = failure instanceof Error ? failure.message : '无法读取净值确认记录'
    journalRecoveryVisible.value = true
  }
}
watch(identity, readPending, { immediate: true })
function storageChanged() {
  if (!busy.value) readPending()
}
onMounted(() => window.addEventListener('storage', storageChanged))
onBeforeUnmount(() => window.removeEventListener('storage', storageChanged))
const selected = computed(() => props.snapshot.candidates.find(item => key(item) === selectedKey.value))
const targets = computed(() => props.snapshot.representation_targets.filter(item => item.side === selected.value?.side && key(item) !== selectedKey.value))
const target = computed(() => targets.value.find(item => key(item) === targetKey.value))
const locked = computed(() => busy.value || props.loading || stale.value || pendingRequest.value !== null)
const canSave = computed(() => identity.value.userId !== null && !journalError.value && !busy.value && !props.loading &&
  (!!pendingRequest.value || (!stale.value && !!selected.value && acknowledged.value && !!choice.value &&
    (choice.value !== 'include' || selected.value.can_include) &&
    (choice.value !== 'represented' || !!target.value))))
const labels: Record<NetWorthDecision, string> = { pending: '待核对', include: '已确认独立纳入', represented: '已由其他记录表达' }
const sourceLabels = { lending: '借贷', debt_plan: '独立计划', reminder: '独立提醒' }
const reason = (item: NetWorthCandidate) => ({
  unknown_balance: '余额未明确，不能独立纳入；不会用零或原始本金补齐。',
  deleted_legacy: '这是已删除但仍有余额的遗留记录，须核对真实债权债务。',
  source_changed: '来源已变化，原确认已失效，请按当前状态重新核对。',
  representation_changed: '原代表记录或其确认已变化，重复关系需要重新核对。',
  linked_account_unavailable: '关联账户不可用，暂不能作为独立余额纳入。',
  source_unavailable: '原确认的来源已缺失，金额保持未知；请核对来源，不能用历史确认补零或恢复余额。',
}[item.pending_reason ?? ''] ?? '尚未确认是否是真实且未重复表达的债权债务。')

function reset() {
  choice.value = ''
  targetKey.value = ''
  acknowledged.value = false
  error.value = ''
  stale.value = false
  reconciliationAcknowledged.value = false
}

async function reconcile() {
  readPending()
  if (!pendingRecord.value || journalError.value || !obsoleteReason.value || !reconciliationAcknowledged.value || busy.value || props.loading) return
  const reviewedRecord = pendingRecord.value
  busy.value = true
  error.value = ''
  try {
    const result = await reconcileNetWorthConfirmation(identity.value, createNetWorthDecisionJournal(identity.value), props.snapshot, reviewedRecord)
    readPending()
    emit('saved', result)
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : '原记录未能保留，请重新核对'
    reconciliationAcknowledged.value = false
  } finally {
    busy.value = false
    readPending()
  }
}
watch(() => props.snapshot, reset)
watch(selectedKey, reset)
watch(choice, () => { acknowledged.value = false; targetKey.value = '' })

async function save() {
  if (!canSave.value) return
  let body: NetWorthDecisionPayload | undefined
  if (!pendingRequest.value && selected.value && choice.value) {
    const item = selected.value
    body = {
      source_type: item.source_type, source_id: item.source_id, source_revision: item.source_revision,
      expected_revision: item.decision_revision, decision: choice.value,
    }
    if (choice.value === 'represented' && target.value) {
      body.represented_by_type = target.value.source_type
      body.represented_by_id = target.value.source_id
      body.represented_by_revision = target.value.revision
    }
  }
  busy.value = true
  error.value = ''
  try {
    const result = await executeNetWorthConfirmation(identity.value, createNetWorthDecisionJournal(identity.value), body)
    readPending()
    emit('saved', result)
  } catch (failure) {
    stale.value = (failure as { status?: number }).status === 409
    error.value = failure instanceof Error ? failure.message : '确认未完成，请查看当前结果后重试。'
  } finally {
    busy.value = false
    readPending()
  }
}
</script>

<template>
  <AppDialog title="核对净值来源" :busy="busy" :return-focus="returnFocus" :fallback-focus="fallbackFocus" @close="emit('close')">
    <section ref="reviewRegion" tabindex="-1" aria-label="净值来源核对内容" :aria-busy="loading">
    <p class="net-worth-review-note">纳入只依据你的明确确认。收付款账户不代表应收应付已经计入；旧提醒本金不会重算。余额或代表关系变化后须重新核对。</p>
    <p v-if="loading" role="status" class="net-worth-review-note">正在加载并核对净值来源…</p>
    <p v-if="refreshError" role="alert" class="net-worth-review-error">{{ refreshError }}</p>
    <button v-if="journalRecoveryVisible" type="button" :class="uiFinanceButton" :disabled="busy" @click="retryWithFocus($event, async () => readPending(), () => reviewRegion)">重新读取确认记录</button>
    <section v-if="pendingRequest || journalError" class="net-worth-confirmation" aria-label="待确认的净值操作">
      <p role="alert" class="net-worth-review-error">{{ journalError || error || '上次确认结果尚未核对，已保留原来源、版本及确认内容。' }}</p>
      <p v-if="pendingRequest" class="net-worth-review-note">关闭、刷新或重新加载不会清除原请求；结果确认前不能生成新的确认。</p>
      <button :aria-busy="busy" v-if="pendingRequest" type="button" :class="uiFinancePrimaryButton" :disabled="!canSave" @click="save">{{ busy ? '正在核对…' : '重试同一确认' }}</button>
      <template v-if="obsoleteReason">
        <p class="net-worth-review-note">{{ obsoleteReason }}，原版本已无法继续提交。上次请求的历史结果仍未知，可以保留原记录后，按当前来源重新核对。</p>
        <label class="net-worth-acknowledgement"><input v-model="reconciliationAcknowledged" type="checkbox" :disabled="busy || loading" />我已核对当前来源，理解上次请求的历史结果仍未知。</label>
        <button type="button" :class="uiFinanceButton" :disabled="busy || loading || !reconciliationAcknowledged" @click="reconcile">保留旧记录，结束本次待确认</button>
      </template>
    </section>
    <p v-if="!snapshot.candidates.length" class="net-worth-review-note">当前没有独立来源。账户内 {{ snapshot.account_component_count }} 项计划与提醒只作余额分解。</p>
    <div class="net-worth-source-list" aria-label="可核对的净值来源">
      <button v-for="item in snapshot.candidates" :key="key(item)" type="button" :disabled="busy || loading || !!pendingRequest || !!journalError" class="net-worth-source"
        :class="{ 'is-selected': key(item) === selectedKey }" :aria-label="`核对 ${item.title}`" :aria-pressed="key(item) === selectedKey" @click="selectedKey = key(item)">
        <span><strong>{{ item.title }}</strong><small>{{ sourceLabels[item.source_type] }} · {{ labels[item.decision] }}<template v-if="item.deleted"> · 已删除遗留</template></small></span>
        <span class="net-worth-source-amount">{{ item.amount === null ? '余额未知' : `${item.side === 'liability' ? '−' : '+'}¥${money(item.amount)}` }}</span>
      </button>
    </div>
    <form v-if="selected" class="net-worth-confirmation" @submit.prevent="save">
      <h3>{{ selected.title }}</h3>
      <p v-if="selected.decision === 'pending'" class="net-worth-review-note">{{ reason(selected) }}</p>
      <fieldset :disabled="locked">
        <legend>此来源如何计入当前净值</legend>
        <label><input v-model="choice" type="radio" value="include" :disabled="!selected.can_include" />独立纳入</label>
        <label><input v-model="choice" type="radio" value="represented" :disabled="targets.length === 0" />已由其他记录表达</label>
        <label v-if="selected.decision !== 'pending'"><input v-model="choice" type="radio" value="pending" />恢复待核对</label>
        <label v-if="choice === 'represented'" class="net-worth-target"><span>由哪条记录表达</span>
          <select v-model="targetKey" class="ledger-form-control" aria-label="由哪条记录表达"><option value="" disabled>请选择同一笔债权或债务的代表记录</option>
            <option v-for="item in targets" :key="key(item)" :value="key(item)">{{ item.source_type === 'account' ? '账户' : '已纳入项' }} · {{ item.title }} · ¥{{ money(item.amount) }}</option>
          </select>
        </label>
        <label v-if="choice" class="net-worth-acknowledgement"><input v-model="acknowledged" type="checkbox" />
          <span v-if="choice === 'include'">我确认这是实际存在、未由账户或其他记录重复表达的独立债权或债务。</span>
          <span v-else-if="choice === 'represented'">我确认此来源与所选代表记录表达同一笔债权或债务。</span>
          <span v-else>我确认撤回此来源的纳入判断，恢复待核对。</span>
        </label>
      </fieldset>
      <p v-if="!pendingRequest && error" role="alert" class="net-worth-review-error">{{ error }}</p>
      <div class="net-worth-review-actions">
        <button type="button" :class="uiFinanceButton" :disabled="busy || loading" @click="emit('refresh', $event, reviewRegion)">重新加载并核对</button>
        <button :aria-busy="busy" v-if="!pendingRequest" type="submit" :class="uiFinancePrimaryButton" :disabled="!canSave || !!journalError">{{ busy ? '正在保存…' : '保存确认' }}</button>
      </div>
    </form>
    <div v-else class="net-worth-review-actions"><button type="button" :class="uiFinanceButton" :disabled="busy || loading" @click="emit('refresh', $event, reviewRegion)">重新加载并核对</button></div>
    </section>
  </AppDialog>
</template>

<style scoped>
.net-worth-review-note { color:var(--ledger-text-secondary); font-size:12px; line-height:1.8; overflow-wrap:anywhere; }
.net-worth-source-list { display:grid; gap:6px; max-height:240px; overflow:auto; margin:16px 0; }
.net-worth-source { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,42%); align-items:center; gap:14px; min-width:0; width:100%; padding:11px 12px; border:1px solid var(--ledger-control-line); border-radius:var(--ledger-control-radius); background:var(--ledger-surface); color:var(--ledger-text); text-align:left; }
.net-worth-source:not(:disabled):hover { background:var(--ledger-action-subtle); }
.net-worth-source:not(:disabled):active { background:var(--ledger-selection); }
.net-worth-source.is-selected { border-color:var(--ledger-selected-control); background:var(--ledger-selection); color:var(--ledger-selection-text); }
.net-worth-source:disabled { color:var(--ledger-text-disabled); background:var(--ledger-surface-subtle); cursor:default; }
.net-worth-source.is-selected:disabled { border-color:var(--ledger-action-disabled); }
.net-worth-source>span:first-child { min-width:0; }.net-worth-source strong { display:block; font-size:13px; font-weight:500; overflow-wrap:anywhere; }.net-worth-source small { display:block; margin-top:4px; color:var(--ledger-text-secondary); font-size:11px; }
.net-worth-source.is-selected small { color:inherit; }.net-worth-source:disabled small { color:var(--ledger-text-disabled); }
.net-worth-source-amount { min-width:0; font-size:13px; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; text-align:right; }.net-worth-source:focus-visible { outline:2px solid var(--ledger-focus-ring); outline-offset:-3px; }
.net-worth-confirmation { border-top:1px solid var(--ledger-divider); padding-top:16px; }.net-worth-confirmation h3 { font-size:14px; font-weight:600; margin-bottom:6px; overflow-wrap:anywhere; }
.net-worth-confirmation fieldset { display:grid; gap:12px; margin-top:15px; min-width:0; }.net-worth-confirmation legend { font-size:12px; font-weight:500; margin-bottom:12px; }.net-worth-confirmation label { display:flex; align-items:flex-start; gap:9px; font-size:13px; line-height:1.7; }
.net-worth-confirmation input { flex:none; margin-top:5px; accent-color:var(--ledger-selected-control); }.net-worth-confirmation label.net-worth-target { display:grid; gap:6px; }.net-worth-target select { width:100%; min-width:0; padding:8px; }
.net-worth-confirmation fieldset:disabled { color:var(--ledger-text-disabled); }
.net-worth-acknowledgement { padding:10px 12px; border-radius:var(--ledger-control-radius); background:var(--ledger-action-subtle); }.net-worth-review-error { margin-top:12px; color:var(--ledger-error-text); font-size:12px; line-height:1.8; overflow-wrap:anywhere; }
.net-worth-review-actions { display:flex; justify-content:flex-end; gap:8px; flex-wrap:wrap; margin-top:18px; }
@media(max-width:600px) { .net-worth-source-list { max-height:190px; }.net-worth-source { grid-template-columns:minmax(0,1fr); gap:8px; }.net-worth-source-amount { text-align:left; }.net-worth-review-actions>* { flex:1; } }
</style>
