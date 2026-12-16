<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { uiFinanceField, uiFinanceInput, uiFinanceMuted, uiFinanceButton, uiFinancePrimaryButton } from '@/design-system/uiClasses'
import { warningClass } from '@/design-system/formStyles'
import { currentQueryIdentity } from '@/platform/query'
import type { Account } from '../api'
import { AdjustmentBlocked, adjustmentCents, adjustmentDifference, adjustmentIntent, formatCents } from '../accountAdjustment'

const props = defineProps<{ account: Account; trigger: HTMLElement | null }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const intent = adjustmentIntent(props.account, currentQueryIdentity())
const pending = shallowRef<Awaited<ReturnType<typeof intent.pending>>>(null)
const error = ref('')
const blocked = ref(false)
const saving = ref(false)
let active = true
onBeforeUnmount(() => { active = false })

const loading = ref(true)
const actual = ref('')
const reason = ref('')
const review = ref(false)
const ending = ref(false)
const expected = computed(() => pending.value?.expected_balance ?? props.account.current_balance)
const difference = computed(() => adjustmentDifference(expected.value, actual.value))

function showPending(data: typeof pending.value) {
  pending.value = data
  if (!data) return
  actual.value = String(data.actual_balance)
  reason.value = data.reason
  review.value = true
  error.value = '校准结果待确认，请用原请求重试。'
}

async function restore() {
  try {
    const data = await intent.pending()
    if (active) showPending(data)
  } catch (cause) {
    blocked.value = true
    error.value = cause instanceof AdjustmentBlocked ? cause.message : '无法读取校准记录，请检查浏览器存储和账本恢复状态。'
  } finally { loading.value = false }
}
void restore()
const invalid = computed(() => actual.value && difference.value === null ? '金额或差额无效，最多两位小数'
  : difference.value === 0 ? '余额一致，无需校准' : '')

async function confirm() {
  if (ending.value || loading.value || saving.value || blocked.value || !difference.value || !reason.value.trim()) return
  if (!review.value) {
    review.value = true
    error.value = ''
    return
  }
  saving.value = true
  try {
    await intent.submit(actual.value, reason.value, pending.value)
    if (active && intent.current()) emit('saved')
  } catch (cause) {
    if (!active) return
    if (cause instanceof AdjustmentBlocked) {
      blocked.value = true
      error.value = cause.message
      return
    }
    showPending(intent.reviewedPayload())
    if (pending.value && (cause as { code?: number })?.code === 42200) {
      error.value = '校准被拒绝。请核对余额和账户流水，确认后可结束核对。'
    }
    if (!pending.value && !blocked.value) {
      const { status, code } = (cause ?? {}) as { status?: number; code?: number }
      blocked.value = status === 409 || status === 404
      error.value = code === 40900 ? '余额已变化，请关闭后核对最新余额。'
        : code === 40903 ? '请求内容冲突，请关闭后核对账户流水。'
          : blocked.value ? '账户不可用，请重新核对。' : '未能提交，请检查金额、原因和浏览器存储。'
      review.value = false
    }
  } finally { saving.value = false }
}
async function finish() {
  if (!ending.value || !pending.value || saving.value || blocked.value) return
  saving.value = true
  try {
    await intent.finishReview(pending.value)
    if (active && intent.current()) emit('close')
  } catch {
    error.value = '无法结束核对，请稍后重新打开。'
    blocked.value = true
    ending.value = false
  } finally { saving.value = false }
}
</script>

<template>
  <AppDialog sheet :title="review ? '确认余额校准' : '余额校准'" :busy="saving" :return-focus="trigger" initial-focus="#adjustment-actual" @close="emit('close')">
    <form id="adjustment-form" class="grid min-w-0 gap-4 [overflow-wrap:anywhere]" @submit.prevent="confirm">
      <strong>{{ account.name }}</strong>
      <p>账面余额　¥{{ expected.toFixed(2) }}</p>
      <p v-if="loading" role="status">正在核对校准记录…</p>
      <template v-else-if="review">
        <p>实际余额　¥{{ formatCents(adjustmentCents(actual)!) }}</p>
        <p>校准原因　{{ reason }}</p>
      </template>
      <template v-else-if="!blocked">
        <label :class="uiFinanceField">实际余额
          <input id="adjustment-actual" v-model="actual" :class="uiFinanceInput" inputmode="decimal" autocomplete="off" placeholder="0.00" required />
        </label>
        <label :class="uiFinanceField">校准原因
          <input v-model="reason" :class="uiFinanceInput" maxlength="500" placeholder="例如：清点现金" required />
        </label>
      </template>
      <p aria-live="polite">{{ invalid || (difference === null ? '差额　—' : '差额　' + (difference > 0 ? '+' : '') + formatCents(difference) + ' 元') }}</p>
      <p :class="uiFinanceMuted">仅记录余额变动，不计入收支。</p>
      <p v-if="ending" role="alert" :class="warningClass">已核对余额和账户流水？仅移除本机待确认记录，已提交的校准不会撤销。</p>
      <p v-else-if="error" role="alert" :class="warningClass">{{ error }}</p>
    </form>
    <template #footer>
      <template v-if="ending">
        <button type="button" :class="uiFinanceButton" :disabled="saving" @click="ending = false">继续核对</button>
        <button type="button" :class="uiFinancePrimaryButton" :disabled="saving" @click="finish">确认结束核对</button>
      </template>
      <button v-else-if="pending && !blocked" type="button" :class="uiFinanceButton" :disabled="saving" @click="ending = true">已查账</button>
      <button v-if="review && !pending && !blocked" type="button" :class="uiFinanceButton" :disabled="saving" @click="review = false">返回修改</button>
      <button v-if="!ending" type="submit" form="adjustment-form" :class="uiFinancePrimaryButton" :disabled="loading || saving || blocked || !difference || !reason.trim()">
        {{ saving ? '提交中…' : pending ? '重试原请求' : review ? '确认校准' : '核对差额' }}
      </button>
    </template>
  </AppDialog>
</template>
