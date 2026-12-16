<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Plus, RefreshCw } from '@lucide/vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import SelectionControl from '@/design-system/components/SelectionControl.vue'
import { inputSoftClass, captionTightClass } from '@/design-system/formStyles'
import { uiControlBounds, uiFinanceFormError, uiFinanceIconButton, uiFinancePrimaryButton, uiSubtleFormButton, uiWidePrimaryButton } from '@/design-system/uiClasses'
import { currentQueryIdentity } from '@/platform/query'
import type { TransactionDialogOptions } from './transactionDialogOptions'
import { RecurringStorageError, actions, current, frequencies, recurring, recurringAmount, type Action, type Draft, type Rule } from './recurring'

const props = defineProps<Pick<TransactionDialogOptions, 'accounts' | 'categories'>>()
const owner = currentQueryIdentity()
let disposed = false
onBeforeUnmount(() => { disposed = true })
const active = () => !disposed && current(owner)
const rules = ref<Rule[]>([])
const today = ref('')
const busy = ref(false)
const message = ref('')
const error = ref('')
const adding = ref(false)
const review = ref<{ rule: Rule; action: Action }>()
const due = computed(() => rules.value.filter(r => r.due).length)
const blank = () => ({
  name: '', type: 'expense' as Draft['type'], account_id: props.accounts[0]?.id ?? '', category_id: '',
  amount: '', start_date: today.value, frequency: 'monthly' as Draft['frequency'], remark: '',
})
const form = ref(blank())
const available = computed(() => props.accounts.filter(a => form.value.type !== 'income' || a.type !== 'prepaid'))
function changeType(value: string) {
  form.value.type = value === 'income' ? 'income' : 'expense'
  form.value.category_id = ''
  if (!available.value.some(a => a.id === form.value.account_id)) form.value.account_id = available.value[0]?.id ?? ''
}
const categories = computed(() => props.categories.filter(c => c.type === form.value.type &&
  !['期初余额', '余额调整', '转账', '还款', '借贷'].includes(c.name.trim()) && !c.name.includes('充值')))
const account = (r: Rule) => props.accounts.find(a => a.id === r.account_id)?.name || '账户不可用'
const category = (r: Rule) => r.category_id ? props.categories.find(c => c.id === r.category_id)?.name || '分类不可用' : '未分类'
function ruleActions(r: Rule): Action[] {
  return r.due ? ['pause', 'skip', 'confirm'] : [r.is_active ? 'pause' : 'resume']
}
const amount = (r: Rule) => (r.type === 'expense' ? '支出' : '收入') + ' ¥' + r.amount.toFixed(2)

async function load(notice = '') {
  if (busy.value || !active()) return
  busy.value = true
  error.value = ''
  message.value = notice
  today.value = ''
  rules.value = []
  try {
    const data = await recurring.list(owner)
    if (!active()) return
    rules.value = data.list
    today.value = data.today
  } catch (e) {
    if (active()) error.value = [404, 405].includes((e as { status?: number })?.status ?? 0)
      ? '当前服务暂不支持周期账单' : '周期账单加载失败，请刷新'
  } finally {
    busy.value = false
  }
}
onMounted(() => load())

function create() {
  const f = form.value
  const money = recurringAmount(f.amount)
  if (f.name.includes('充值') || f.remark.includes('充值')) {
    error.value = '充值不支持周期入账'
    return
  }
  if (!money || !f.name.trim() || !f.start_date || !available.value.some(a => a.id === f.account_id) ||
    (f.category_id && !categories.value.some(c => c.id === f.category_id))) {
    error.value = '请检查名称、账户、分类和日期，金额须大于零且最多两位小数'
    return
  }
  const draft: Draft = { ...f, category_id: f.category_id || undefined, name: f.name.trim(), remark: f.remark.trim(), amount: money }
  void save(() => recurring.create(owner, draft, active), '已创建周期账单')
}

function act(rule: Rule, action: Action) {
  void save(() => recurring.act(owner, rule, action), { confirm: '已入账', skip: '已跳过本期', resume: '已恢复', pause: '已暂停' }[action])
}

async function save(write: () => Promise<unknown>, notice: string) {
  if (busy.value || !active()) return
  busy.value = true
  error.value = ''
  try {
    await write()
  } catch (e) {
    if (!active()) return
    if (e instanceof RecurringStorageError) { error.value = e.message; return }
    const status = (e as { status?: number })?.status
    if (adding.value && status !== 409) {
      error.value = status === 400 || status === 422 ? '请核对账单信息' : '保存结果未确认，可重试原账单或关闭后刷新核对'
      return
    }
    notice = status === 409 ? '账单已变化，请重新核对' : '操作结果未确认，请核对账单'
  } finally {
    busy.value = false
  }
  if (!active()) return
  adding.value = false
  review.value = undefined
  await load(notice)
}
</script>

<template>
  <div class="space-y-3 border-t border-(--ledger-divider) pt-3 [overflow-wrap:anywhere]" :aria-busy="busy">
    <div class="flex flex-wrap items-center gap-2">
      <span class="mr-auto text-sm text-(--ledger-text-secondary)">{{ today ? '待处理 ' + due : busy ? '加载中…' : '' }}</span>
      <button :class="uiFinanceIconButton" aria-label="刷新周期账单" :disabled="busy" @click="load()"><RefreshCw :size="17" /></button>
      <button v-if="today" :class="uiFinancePrimaryButton" :disabled="busy || !accounts.length" @click="form = blank(); adding = true"><Plus :size="16" />新增账单</button>
    </div>
    <p v-if="message" role="status" class="text-sm">{{ message }}</p>
    <p v-if="error && !adding" role="alert" :class="uiFinanceFormError">{{ error }}</p>
    <p v-if="today && (!accounts.length || !rules.length)" class="text-sm text-(--ledger-text-secondary)">{{ accounts.length ? '到期后逐笔确认，不会自动入账。' : '需要可用账户才能新增账单' }}</p>
    <article v-for="r in rules" :key="r.id" class="space-y-2 rounded-(--ledger-card-radius) bg-(--ledger-surface-subtle) p-3">
      <div class="flex flex-wrap justify-between gap-2 font-semibold">
        <h3>{{ r.name }}</h3>
        <span :class="r.type === 'expense' ? 'text-(--ledger-expense)' : 'text-(--ledger-income)'">{{ amount(r) }}</span>
      </div>
      <p class="text-sm">{{ !r.is_active ? '已暂停' : r.due ? '待处理' : '下次' }} · {{ r.next_date }} · {{ frequencies[r.frequency] }}</p>
      <p class="text-sm text-(--ledger-text-secondary)">{{ account(r) }} · {{ category(r) }} {{ r.remark }}</p>
      <div class="flex flex-wrap items-center justify-end gap-2">
        <button v-for="a in ruleActions(r)" :key="a"
          :disabled="busy" :class="a === 'confirm' ? uiFinancePrimaryButton : uiSubtleFormButton" @click="review = {rule:r, action:a}">{{ actions[a] }}</button>
      </div>
    </article>
    <AppDialog v-if="review" :title="actions[review.action]" :busy="busy" sheet @close="review = undefined">
      <div class="space-y-2 [overflow-wrap:anywhere]">
        <strong>{{ review.rule.name }} · {{ amount(review.rule) }}</strong>
        <p>{{ review.rule.next_date }} · {{ account(review.rule) }} · {{ category(review.rule) }}</p>
      </div>
      <template #footer><button :class="uiWidePrimaryButton" :disabled="busy" @click="act(review.rule, review.action)">{{ review.action === 'confirm' ? '确认记入账本' : '确定' + actions[review.action] }}</button></template>
    </AppDialog>
    <AppDialog v-if="adding" title="新增周期账单" :busy="busy" sheet @close="adding = false; error = ''">
      <form id="recurring-create" @submit.prevent="create" @keydown.enter="$event.isComposing && $event.preventDefault()">
        <fieldset class="min-w-0 space-y-3" :disabled="busy">
          <SelectionControl :model-value="form.type" label="账单类型" :options="[{value:'expense',label:'支出'},{value:'income',label:'收入'}]" solid :disabled="busy"
            @update:model-value="changeType" />
          <label class="block"><span :class="captionTightClass">名称</span><input v-model="form.name" required maxlength="100" :class="inputSoftClass" /></label>
          <label class="block"><span :class="captionTightClass">金额（元）</span><input v-model="form.amount" required maxlength="24" inputmode="decimal" :class="inputSoftClass" /></label>
          <label class="block"><span :class="captionTightClass">账户</span><select v-model="form.account_id" required :class="inputSoftClass"><option v-for="a in available" :key="a.id" :value="a.id">{{ a.name }}</option></select></label>
          <label class="block"><span :class="captionTightClass">分类</span><select v-model="form.category_id" :class="inputSoftClass"><option value="">未分类</option><option v-for="c in categories" :key="c.id" :value="c.id">{{ c.name }}</option></select></label>
          <label class="block"><span :class="captionTightClass">起始日期</span><input v-model="form.start_date" required type="date" :style="uiControlBounds" :class="inputSoftClass" /></label>
          <label class="block"><span :class="captionTightClass">周期</span><select v-model="form.frequency" :class="inputSoftClass"><option v-for="(label,key) in frequencies" :key="key" :value="key">{{ label }}</option></select></label>
          <label class="block"><span :class="captionTightClass">备注（选填）</span><input v-model="form.remark" maxlength="255" :class="inputSoftClass" /></label>
        </fieldset>
        <p v-if="error" role="alert" :class="uiFinanceFormError">{{ error }}</p>
      </form>
      <template #footer><button type="submit" form="recurring-create" :class="uiWidePrimaryButton" :disabled="busy">保存账单</button></template>
    </AppDialog>
  </div>
</template>
