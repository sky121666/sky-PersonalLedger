<script setup lang="ts">
import { quickEntryJournal, type QuickRecord } from './quickEntryJournal'
import type { CreateTransactionParams } from '@/modules/transactions'
import { shallowRef, computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { useRouter } from 'vue-router'
import { Camera, ImagePlus, ScanLine, TextCursorInput, ShieldCheck, SlidersHorizontal, CircleAlert } from '@lucide/vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { uiFinanceField, uiFinanceInput, uiFinanceFormError, uiFinancePrimaryButton, uiFinanceSubtleButton } from '@/design-system/uiClasses'
import { useAccounts } from '@/modules/accounts'
import { useCategories } from '@/modules/classification'
import { transactionCommands } from '@/modules/transactions'
import { currentQueryIdentity, useQueryIdentity } from '@/platform/query'
import { toast } from '@/composables/useToast'
import { aiQueries } from './queries'
import { automaticTransaction, probe, readImage, recognize, reviewBlock, setMerchantPreference, transactionFor, validLimit, type Candidate, type InputKind } from './quickEntry'

const emit = defineEmits<{ close: [] }>()
const formId = useId()
const router = useRouter()
function configure() {
  emit('close')
  void router.push('/ai/settings')
}
const identity = useQueryIdentity()
const session = identity.value
const controller = new AbortController()
const mounted = () => !controller.signal.aborted && identity.value === session && JSON.stringify(currentQueryIdentity()) === JSON.stringify(session)
onBeforeUnmount(() => controller.abort())
watch(identity, () => controller.abort(), { flush: 'sync' })
const providers = useQuery(aiQueries.providers(session))
const accounts = useAccounts()
const categories = useCategories()
const reads = [providers, accounts, categories]
const failed = computed(() => reads.some(query => query.isError.value))
const loading = computed(() => reads.some(query => query.isFetching.value || query.isPending.value))
const services = computed(() => providers.data.value?.filter(item => item.enabled) ?? [])
const available = computed(() => accounts.data.value?.list.filter(item => item.is_archived === false && !!item.id.trim()) ?? [])
const choices = computed(() => categories.data.value ?? [])
const provider = ref('')
const account = ref('')
const service = computed(() => services.value.find(item => item.id === provider.value))
const selected = computed(() => available.value.find(item => item.id === account.value))
const kind = ref<InputKind>('image')
const image = ref('')
const text = ref('')
const picker = ref<HTMLInputElement>()
const camera = ref<HTMLInputElement>()
const amountField = ref<HTMLInputElement>()
const automatic = ref(false)
const limit = ref('')
const candidate = ref<Candidate>()
const reviewAccount = ref('')
const original = ref<Pick<Candidate, 'remark' | 'type'>>()
const remember = ref(false)
const merchant = computed(() => original.value?.remark.trim() ? original.value.remark : '')
const busy = ref('')
const error = ref('')
const result = ref('')
let journal: ReturnType<typeof quickEntryJournal> | undefined
const active = () => journal?.current() ?? false
const entry = shallowRef<QuickRecord>()
const attempt = computed(() => entry.value?.payload)
const restoring = ref(true)
const storageError = ref('')
const sending = ref(false)
const savingPreference = ref(false)
const waiting = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => clearTimeout(timer))

async function restore() {
  restoring.value = true
  try {
    journal = quickEntryJournal(session, mounted)
    const saved = await journal.read()
    if (!active()) return
    entry.value = saved
    storageError.value = ''
    waiting.value = !!saved && saved.deadline > Date.now()
    if (saved && waiting.value) {
      timer = setTimeout(() => { waiting.value = false }, saved.deadline - Date.now())
    }
  } catch {
    storageError.value = '无法核实本地待核对记录，已暂停记账。请先查账并检查浏览器存储。'
  } finally { restoring.value = false }
}
void restore()
const allowedCategories = computed(() => choices.value.filter(c => c.type === candidate.value?.type))
const visibleCategory = computed(() => allowedCategories.value.find(c => c.id === candidate.value?.category_id)?.id ?? '')
const blocked = computed(() => candidate.value ? reviewBlock(candidate.value, account.value) : '')
const ready = computed(() => !restoring.value && !storageError.value && active() && !sending.value && !failed.value && !loading.value && !busy.value && !attempt.value)
const canSend = computed(() => ready.value && service.value && selected.value &&
  (kind.value === 'image' ? !!image.value : !!text.value.trim() && Array.from(text.value).length <= 2048) &&
  (!automatic.value || validLimit(limit.value)))
const payload = computed(() => {
  if (!candidate.value || !selected.value) return null
  const destination = available.value.find(a => a.id === reviewAccount.value)
  const transaction = transactionFor(candidate.value, account.value, choices.value)
  return transaction && destination?.id ? { ...transaction, account_id: destination.id } : null
})
const recommendation = computed(() => {
  const suggestion = candidate.value?.suggestion
  if (!suggestion || !merchant.value || candidate.value?.type !== original.value?.type || blocked.value) return
  const destination = available.value.find(a => a.id === suggestion.account_id)
  const category = allowedCategories.value.find(c => c.id === suggestion.category_id)
  if (!destination || !category) return
  return {
    destination, category, remembered: suggestion.source === 'remembered',
    matches: reviewAccount.value === destination.id && candidate.value?.category_id === category.id,
  }
})
watch(() => candidate.value?.type, () => { remember.value = false })

function applySuggestion() {
  const choice = recommendation.value
  if (!ready.value || !choice || !candidate.value) return
  reviewAccount.value = choice.destination.id
  candidate.value.category_id = choice.category.id
}

async function forget() {
  const item = candidate.value
  if (!ready.value || !active() || !item || !recommendation.value?.remembered) return
  busy.value = '正在忘记…'
  error.value = ''
  remember.value = false
  try {
    await setMerchantPreference(session, controller.signal, { action: 'forget', merchant: merchant.value, type: item.type })
    if (active() && item === candidate.value) {
      item.suggestion = undefined
      toast.success('已忘记这家')
    }
  } catch {
    if (active() && item === candidate.value) error.value = '未能确认已忘记，请重试。'
  } finally { busy.value = '' }
}
watch([service, kind], () => { result.value = ''; error.value = '' })
watch(automatic, () => { limit.value = '' })

function message(reason: unknown) {
  return reason instanceof Error ? reason.message : '操作失败，请稍后再试。'
}

async function pick(file?: File) {
  if (!file || busy.value || candidate.value || attempt.value) return
  image.value = ''
  error.value = ''
  busy.value = '读取图片中…'
  try {
    const value = await readImage(file)
    if (active()) { kind.value = 'image'; image.value = value }
  } catch (reason) { error.value = message(reason) }
  finally { busy.value = '' }
}
function choose(event: Event) {
  const input = event.target as HTMLInputElement
  void pick(input.files?.[0])
  input.value = ''
}
function paste(event: ClipboardEvent) {
  const file = event.clipboardData?.files[0]
  if (file) { event.preventDefault(); void pick(file) }
}

async function testModel() {
  if (!ready.value || !service.value) return
  busy.value = '测试中…'
  result.value = error.value = ''
  const target = service.value
  try {
    const response = await probe(session, controller.signal, target.id, kind.value)
    if (active() && service.value === target && response.model !== target.model) throw Error('模型配置已更改，请重新打开。')
    if (active() && service.value === target) result.value = response.model + (response.supported ? ' · 测试通过' : ' · 暂不支持此输入')
  } catch (reason) { if (active()) error.value = message(reason) }
  finally { busy.value = '' }
}

async function identify() {
  if (!canSend.value || candidate.value || !active()) return
  const target = service.value
  const destination = selected.value
  const ceiling = automatic.value ? limit.value : ''
  const source = kind.value === 'image' ? { image_data_url: image.value } : { text: text.value }
  busy.value = '识别中…'
  error.value = ''
  try {
    const item = await recognize(session, controller.signal, provider.value, account.value, source, target?.updated_at)
    if (!active() || attempt.value) return
    original.value = { remark: item.remark, type: item.type }
    reviewAccount.value = account.value
    candidate.value = item
    const transaction = automaticTransaction(item, account.value, choices.value, ceiling)
    if (transaction && !document.hidden && target === service.value && destination === selected.value && !failed.value && !loading.value) {
      await save(transaction, '', () => !document.hidden && target === service.value && destination === selected.value)
    } else {
      busy.value = ''
      await nextTick()
      amountField.value?.focus()
    }
  } catch (reason) { if (active()) error.value = message(reason) + ' 未记账。' }
  finally { busy.value = '' }
}

async function save(transaction: CreateTransactionParams, rememberMerchant = '', autoAllowed?: () => boolean) {
  if (!journal || !active() || sending.value || waiting.value || storageError.value || restoring.value) return
  const retry = !!attempt.value
  sending.value = true
  let prepared = false
  error.value = ''
  try {
    const claimed = await journal.claim(entry.value, transaction)
    if (!active()) return
    entry.value = claimed
    if (!retry && (failed.value || loading.value || !payload.value || (autoAllowed && !autoAllowed()))) {
      entry.value = await journal.clear(claimed, true)
      return
    }
    prepared = true
    await send(claimed, retry, rememberMerchant)
  } catch {
    if (mounted()) storageError.value = prepared ? '请先查账并重新打开核对。' : '本地记录已变化或无法保存。请重新打开核对，本次未发送。'
  } finally { sending.value = false }
}

async function send(claimed: QuickRecord, retry: boolean, rememberMerchant: string) {
  const transaction = claimed.payload
  if (!transaction || !journal || !active()) return
  try {
    const saved = await transactionCommands.create(session, transaction)
    if (typeof saved?.id !== 'string' || !saved.id.trim() || saved.account_id !== transaction.account_id || saved.type !== transaction.type ||
      saved.amount !== transaction.amount || saved.category_id !== transaction.category_id ||
      (saved.remark ?? '') !== (transaction.remark ?? '') || saved.transaction_date?.split('T')[0] !== transaction.transaction_date ||
      ('idempotency_key' in saved && saved.idempotency_key !== transaction.idempotency_key) ||
      (saved.user_id !== undefined && saved.user_id !== session.userId)) throw Error('无法核实交易')
  } catch (reason) {
    if (!active()) return
    const status = (reason as { status?: number } | null)?.status
    const rejected = !retry && candidate.value && (status === 400 || status === 422)
    try {
      if (rejected) {
        entry.value = await journal.clear(claimed, true)
        error.value = '未记账，' + message(reason)
      } else {
        entry.value = await journal.release(claimed)
      }
    } catch {
      storageError.value = rejected ? '未记账，本地记录未能清理。请重新打开核对。' : '记账结果未知，本地记录未能更新。请先查账。'
    }
    return
  }
  if (!active()) return
  let cleared: QuickRecord
  try {
    cleared = await journal.clear(claimed, true)
  } catch {
    storageError.value = '已记账，本地记录未能清理。请勿重复记账，重新打开后查账结束。'
    return
  }
  // A confirmed transaction must never become retryable if the preference fails.
  let feedback = '已记账'
  if (active() && !retry && rememberMerchant && transaction.category_id &&
    (transaction.type === 'expense' || transaction.type === 'income')) {
    savingPreference.value = true
    try {
      await setMerchantPreference(session, controller.signal, {
        action: 'remember', merchant: rememberMerchant, type: transaction.type,
        account_id: transaction.account_id, category_id: transaction.category_id,
      })
      feedback = '已记账，已记住这家'
    } catch { feedback = '已记账，商户偏好未保存' }
  }
  if (active()) {
    entry.value = cleared
    controller.abort()
    toast.success(feedback)
    emit('close')
  }
}
async function finishReview() {
  if (!journal || !active() || !entry.value?.payload || sending.value || waiting.value || storageError.value) return
  sending.value = true
  try {
    await journal.clear(entry.value)
    if (active()) emit('close')
  } catch {
    storageError.value = '本地记录未能清理，请重新打开核对。'
  } finally { sending.value = false }
}
function submit() {
  if (attempt.value) return
  if (!candidate.value) void identify()
  else if (ready.value && payload.value) void save(payload.value, remember.value ? merchant.value : '')
}
function back() {
  original.value = undefined
  remember.value = false
  candidate.value = undefined
  error.value = ''
  automatic.value = false
}
</script>

<template>
  <AppDialog :title="attempt ? '记账状态' : candidate ? '核对交易' : '智能快记'" mobile-fullscreen
    :busy="sending" initial-focus="[data-quick-start]" @close="emit('close')">
    <p v-if="storageError" role="alert" :class="uiFinanceFormError">{{ storageError }}</p>
    <p v-else-if="restoring" role="status">正在读取待核对记录…</p>
    <div v-else-if="attempt" class="quick" role="status">
      <strong>{{ attempt.type === 'expense' ? '支出' : '收入' }} ¥{{ attempt.amount.toFixed(2) }}</strong>
      <p>{{ attempt.transaction_date }} · {{ available.find(a => a.id === attempt?.account_id)?.name || '原账户' }} · {{ choices.find(c => c.id === attempt?.category_id)?.name || '原分类' }}</p>
      <p>{{ attempt.remark }}</p>
      <p>{{ savingPreference ? '已记账，正在保存偏好…' : waiting ? '上次记账可能仍在处理中，请稍后查账。' : sending ? '正在记账…' : '未能确认记账结果。请先查账，重试将使用原内容和原记账标识。' }}</p>
    </div>
    <form v-else :id="formId" class="quick" @submit.prevent="submit" @paste="paste">
      <div v-if="failed" role="alert">服务、账户或分类读取失败。
        <button type="button" :class="uiFinanceSubtleButton" @click="reads.forEach(q => q.refetch())">重新加载</button>
      </div>
      <p v-else-if="loading" role="status">正在读取账本…</p>
      <fieldset v-if="!candidate" :disabled="!!busy">
        <div class="line">
          <label :class="uiFinanceField">AI 服务
            <select v-model="provider" data-quick-start :class="uiFinanceInput">
              <option disabled value="">选择服务和模型</option>
              <option v-for="p in services" :key="p.id" :value="p.id">{{ p.name }} · {{ p.model }}</option>
            </select>
          </label>
          <label :class="uiFinanceField">记入账户
            <select v-model="account" :class="uiFinanceInput">
              <option disabled value="">选择账户</option>
              <option v-for="a in available" :key="a.id" :value="a.id">{{ a.name }}</option>
            </select>
          </label>
        </div>
        <button v-if="!loading && !failed && !services.length" type="button" :class="uiFinancePrimaryButton" @click="configure">
          <SlidersHorizontal :size="17" />去 AI 设置添加或启用模型
        </button>
        <p v-else-if="!loading && !failed && !available.length">请先添加可用账户。</p>
        <div class="line sources" role="group" aria-label="输入方式">
          <button type="button" :class="kind === 'image' ? uiFinancePrimaryButton : uiFinanceSubtleButton" :aria-pressed="kind === 'image'" @click="kind = 'image'"><ScanLine :size="18" />识图</button>
          <button type="button" :class="kind === 'text' ? uiFinancePrimaryButton : uiFinanceSubtleButton" :aria-pressed="kind === 'text'" @click="kind = 'text'"><TextCursorInput :size="18" />文字</button>
        </div>
        <template v-if="kind === 'image'">
          <img v-if="image" :src="image" alt="待识别图片预览" />
          <div class="line">
            <input ref="picker" hidden type="file" accept="image/jpeg,image/png" @change="choose" />
            <input ref="camera" hidden type="file" accept="image/jpeg,image/png" capture="environment" @change="choose" />
            <button type="button" :class="uiFinanceSubtleButton" @click="picker?.click()"><ImagePlus :size="18" />{{ image ? '换图' : '选图' }}</button>
            <button type="button" :class="uiFinanceSubtleButton" @click="camera?.click()"><Camera :size="18" />拍照</button>
          </div>
          <small v-if="!image">可粘贴截图 · JPG / PNG ≤ 4 MiB</small>
        </template>
        <label v-else :class="uiFinanceField">单笔收支
          <textarea v-model="text" :class="uiFinanceInput" rows="3" placeholder="例如，今天午餐花了 28.50 元" />
          <small>{{ Array.from(text).length }} / 2048 字</small>
        </label>
        <label class="check">本次自动记一笔<input v-model="automatic" type="checkbox" /></label>
        <label v-if="automatic" :class="uiFinanceField">单笔上限（元）
          <input v-model="limit" inputmode="decimal" :class="uiFinanceInput" placeholder="例如 50.00" :aria-invalid="!!limit && !validLimit(limit)" />
          <small v-if="limit && !validLimit(limit)" :class="uiFinanceFormError">请输入 0.01 至 10000 元，最多两位小数。</small>
          <small v-else>超限或识别存疑时，先由你核对。</small>
        </label>
        <template v-if="service">
          <div class="recipient">
            <ShieldCheck :size="18" aria-hidden="true" />
            <small>发送{{ kind === 'image' ? '整张图片' : '输入文字' }}至 {{ service.name }} · {{ service.model }}。能力测试仅发样本，调用可能计费。</small>
          </div>
          <button type="button" class="probe" :disabled="!ready" @click="testModel">测试{{ kind === 'image' ? '识图' : '文字' }}能力</button>
          <p v-if="result" role="status">{{ result }}</p>
        </template>
      </fieldset>
      <fieldset v-else :disabled="!!blocked || !!busy || sending">
        <div class="context-line"><strong>{{ merchant || '交易' }}</strong><small>置信度 {{ (candidate.confidence * 100).toFixed(0) }}%</small></div>
        <p v-if="!selected" role="alert" :class="uiFinanceFormError">原账户不可用，请返回重选。</p>
        <div v-if="recommendation" class="suggestion">
          <button type="button" :disabled="!ready || recommendation.matches" @click="applySuggestion">
            <small>{{ recommendation.remembered ? '已记住' : '历史推荐' }}</small>
            <strong>{{ recommendation.destination.name }} · {{ recommendation.category.name }}</strong>
            <span>{{ recommendation.matches ? '已选' : '采用' }}</span>
          </button>
          <button v-if="recommendation.remembered" type="button" class="probe" :disabled="!ready" @click="forget">忘记</button>
        </div>
        <p v-if="blocked" role="alert" :class="uiFinanceFormError">{{ blocked }}</p>
        <div v-if="candidate.warnings.length" class="risk" role="alert"><CircleAlert :size="18" aria-hidden="true"/>{{ candidate.warnings.join(' · ') }}</div>
        <label :class="uiFinanceField">金额（{{ candidate.currency }}）
          <input ref="amountField" v-model="candidate.amount" class="amount" :data-kind="candidate.type" :class="uiFinanceInput" inputmode="decimal" />
        </label>
        <div class="line">
          <label :class="uiFinanceField">收支
            <select v-model="candidate.type" :class="uiFinanceInput" @change="candidate.category_id = ''"><option value="expense">支出</option><option value="income">收入</option></select>
          </label>
          <label :class="uiFinanceField">分类
            <select :value="visibleCategory"
              :class="uiFinanceInput" @change="candidate.category_id = ($event.target as HTMLSelectElement).value">
              <option disabled value="">请重新选择分类</option>
              <option v-for="c in allowedCategories" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
          </label>
        </div>
        <label :class="uiFinanceField">记入账户
          <select v-model="reviewAccount" :class="uiFinanceInput">
            <option v-for="a in available" :key="a.id" :value="a.id">{{ a.name }}</option>
          </select>
        </label>
        <label :class="uiFinanceField">交易日期<input v-model="candidate.transaction_date" :class="uiFinanceInput" type="date" /></label>
        <label :class="uiFinanceField">备注<input v-model="candidate.remark" :class="uiFinanceInput" /></label>
        <label v-if="merchant && !blocked" class="check">记住这家<input v-model="remember" type="checkbox" /></label>
        <small v-if="!blocked && !payload">请核对正数金额（最多两位小数）、账户、分类和日期。</small>
      </fieldset>
      <p v-if="error" role="alert" :class="uiFinanceFormError">{{ error }}</p>
    </form>
    <template #footer>
      <button v-if="storageError || restoring" type="button" :class="uiFinanceSubtleButton" @click="emit('close')">关闭</button>
      <template v-else-if="attempt">
        <button type="button" :class="uiFinanceSubtleButton" :disabled="sending || waiting" @click="finishReview">已查账，结束</button>
        <button type="button" :class="uiFinancePrimaryButton" :disabled="sending || waiting" @click="save(attempt)">{{ savingPreference ? '已记账' : sending || waiting ? '记账中…' : '原样重试' }}</button>
      </template>
      <template v-else>
        <button type="button" :class="uiFinanceSubtleButton" :disabled="!!candidate && (!!busy || sending)" @click="candidate ? back() : emit('close')">{{ candidate ? '返回' : '取消' }}</button>
        <button type="submit" :form="formId" :class="uiFinancePrimaryButton" :disabled="candidate ? !ready || !payload : !canSend">
          {{ busy || (candidate ? '确认记账' : automatic ? '发送识别并记账' : '发送并识别') }}
        </button>
      </template>
    </template>
  </AppDialog>
</template>

<style scoped>
.quick, .quick fieldset { display: grid; gap: .8rem; min-width: 0; grid-template-columns: minmax(0, 1fr); overflow-wrap: anywhere; }
.line { display: flex; flex-wrap: wrap; gap: .65rem; }
.line > :not([hidden]) { flex: 1 1 8rem; min-width: 0; }
.quick small { color: var(--ledger-text-secondary); line-height: 1.55; }
.quick img { justify-self: center; max-width: 100%; max-height: 18dvh; object-fit: contain; border-radius: 8px; }
.quick .amount { font-size: 1.6rem; font-weight: 600; font-variant-numeric: tabular-nums; }
.check, .context-line { display: flex; align-items: center; justify-content: space-between; gap: .65rem; flex-wrap: wrap; }
.check { min-height: 44px; font-weight: 550; border-top: 1px solid var(--ledger-line-subtle); padding-top: .5rem; }
.quick select { width: 100%; min-height: 44px; text-overflow: ellipsis; }
.recipient, .risk { display: flex; gap: .5rem; align-items: flex-start; color: var(--ledger-text-secondary); }
.recipient svg, .risk svg { flex: none; margin-top: .12rem; }
.risk { padding: .6rem .75rem; color: var(--ledger-warning-text); background: var(--ledger-warning-surface); border-radius: .75rem; font-size: .9rem; }
.probe { color: var(--ledger-action); font-weight: 600; min-height: 44px; justify-self: start; font-size: .9rem; }
.quick .amount[data-kind=expense] { color: var(--ledger-expense); }
.quick .amount[data-kind=income] { color: var(--ledger-income); }
.suggestion { display: flex; align-items: center; gap: .5rem; background: color-mix(in srgb, var(--ledger-action) 8%, transparent); border-radius: .75rem; padding-inline: .65rem; }
.suggestion button:first-child { flex: 1; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: .1rem .5rem; text-align: start; align-items: center; padding-block: .45rem; min-height: 44px; }
.suggestion span { grid-area: 1 / 2 / 3; color: var(--ledger-action); font-weight: 600; }
.suggestion .probe { min-width: 44px; }
.sources { flex-wrap: nowrap; }
.check input { width: 1.25rem; height: 1.25rem; accent-color: var(--ledger-action); }
</style>
