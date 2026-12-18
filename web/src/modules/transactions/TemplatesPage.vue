<script setup lang="ts">
import {
  uiControlBounds,
  uiFinanceIconButton,
  uiLargeEmptyPanel,
  uiSmallPrimaryButton,
  uiEmptyPanel,
  uiStrongText,
  uiBodyBelow,
  uiIconTile,
  uiPlainFieldset,
  uiWidePrimaryButton,
  uiHintAfter,
  uiSubtleFormButton,
  uiDangerFormButton,
  uiFinanceFormError
} from '@/design-system/uiClasses'
import { inputSoftClass, captionTightClass, warningClass, deleteIconClass } from '@/design-system/formStyles'
import { retryWithFocus } from '@/design-system/retryFocus'
import AppDialog from '@/design-system/components/AppDialog.vue'
import FinancePage from '@/design-system/components/FinancePage.vue'
import SelectionControl from '@/design-system/components/SelectionControl.vue'
import { computed, defineAsyncComponent, nextTick, ref, watch } from 'vue'
import dayjs from 'dayjs'
import { Bolt, Bookmark, Clock3, Plus, Trash2 } from '@lucide/vue'

import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { useQueryIdentity } from '@/platform/query'
import type { QuickTemplate } from '@/modules/transactions/templateApi'
import { toast } from '@/composables/useToast'
import { toLedgerInstant } from '@/utils/ledgerDate'
import { useTemplateWrite } from './useTemplateWrite'
import { transactionQueries } from './queries'
import { useTemplateOptions } from './useTransactionOptions'
import { templateCommands } from './commands'

const RecurringPanel = defineAsyncComponent(() => import('./RecurringPanel.vue'))
const recurringOpen = ref(false)
const dialogTrigger = ref<HTMLElement | null>(null)
const dialogFallback = ref<HTMLElement | null>(null)
const templateList = ref<HTMLElement | null>(null)
function captureDialogTrigger(event?: Event) {
  if (typeof document === 'undefined') return
  dialogTrigger.value = event?.currentTarget instanceof HTMLElement ? event.currentTarget : document.activeElement as HTMLElement | null
}

const identity = useQueryIdentity()
watch(identity, () => {
  recurringOpen.value = false
}, { flush: 'sync' })
const queryClient = useQueryClient()
const templateOptions = computed(() => transactionQueries.templates(identity.value))
const templateQuery = useQuery(templateOptions)
const optionQuery = useTemplateOptions()
const templates = computed(() => {
  void templateQuery.data.value
  return identity.value.userId === null ? [] : queryClient.getQueryData<QuickTemplate[]>(templateOptions.value.queryKey) || []
})
const choices = optionQuery.data
const accounts = computed(() => choices.value?.accounts || [])
const categories = computed(() => choices.value?.categories || [])
const loading = computed(() => templateQuery.isFetching.value || optionQuery.isFetching.value)
const retryingLoad = ref(false)
const loadError = computed(() => identity.value.userId === null || templateQuery.isError.value || Object.keys(optionQuery.failures.value).length > 0)
const submitting = ref(false)
const createError = ref('')
const deleteError = ref('')
const showCreate = ref(false)
const applyingTemplate = ref<Pick<QuickTemplate, 'id' | 'name' | 'amount'> | null>(null)
const applyAmount = ref<HTMLInputElement | null>(null)
const deletingTemplate = ref<QuickTemplate | null>(null)
const applyWrite = useTemplateWrite()
const { pending: pendingApply, error: applyError, ready: applyReady, restoring: restoringApply,
  saving: applying, locked: applyLocked, terminal: applyTerminal } = applyWrite

const form = ref({
  name: '',
  type: 'expense' as 'expense' | 'income',
  amount: '',
  account_id: '',
  category_id: '',
  remark: '',
})
const applyForm = ref({ amount: '', transaction_date: dayjs().format('YYYY-MM-DDTHH:mm') })
const createErrors = ref<Partial<Record<'name' | 'amount' | 'account_id' | 'category_id', string>>>({})
const applyErrors = ref<Partial<Record<'amount' | 'transaction_date', string>>>({})
const composing = ref(false)

const activeAccounts = computed(() => accounts.value.filter((account) => !account.is_archived))
const filteredCategories = computed(() => categories.value.filter((category) => category.type === form.value.type))
const canCreate = computed(() => identity.value.userId !== null && !loading.value && !retryingLoad.value && !loadError.value && activeAccounts.value.length > 0 && categories.value.length > 0)
const missingPrerequisites = computed(() => !loading.value && !loadError.value && !!choices.value
  && (!activeAccounts.value.length || !categories.value.length))

function guardComposition(event: KeyboardEvent) {
  if (composing.value || event.isComposing || event.keyCode === 229) event.preventDefault()
}

async function focusFormError(formId: string, errors: Record<string, string | undefined>) {
  const first = Object.keys(errors)[0]
  if (!first) return
  await nextTick()
  document.getElementById(formId)?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus()
}

for (const field of ['name', 'amount', 'account_id', 'category_id'] as const) {
  watch(() => form.value[field], () => { delete createErrors.value[field] }, { flush: 'sync' })
}
for (const field of ['amount', 'transaction_date'] as const) {
  watch(() => applyForm.value[field], () => { delete applyErrors.value[field] }, { flush: 'sync' })
}
watch([showCreate, applyingTemplate], () => { composing.value = false })
watch(deletingTemplate, () => { deleteError.value = '' }, { flush: 'sync' })

watch([() => identity.value.userId, () => identity.value.sessionGeneration], ([userId]) => {
  if (userId !== null) void applyWrite.restore()
}, { immediate: true })
watch(() => identity.value.sessionGeneration, () => {
  showCreate.value = false
  applyingTemplate.value = null
  deletingTemplate.value = null
}, { flush: 'sync' })
function pendingTemplateForm(pending: Extract<NonNullable<typeof pendingApply.value>, { kind: 'template' }>) {
  return {
    amount: String(pending.payload.amount),
    transaction_date: dayjs(pending.payload.transaction_date).format('YYYY-MM-DDTHH:mm'),
  }
}

watch(applyingTemplate, (template) => { if (!template) applyWrite.close() }, { flush: 'sync' })
watch(pendingApply, (pending) => {
  if (!applyingTemplate.value || pending?.kind !== 'template') return
  applyingTemplate.value = { id: pending.templateID, name: pending.templateName, amount: pending.payload.amount || 0 }
  applyForm.value = pendingTemplateForm(pending)
}, { flush: 'sync' })

async function loadData() {
  if (identity.value.userId === null || loading.value || retryingLoad.value) return
  retryingLoad.value = true
  try {
    await Promise.all([templateQuery.refetch(), optionQuery.load(true)])
  } finally {
    retryingLoad.value = false
  }
}

function accountName(id: string) {
  return accounts.value.find((account) => account.id === id)?.name || '账户不可用'
}

function categoryName(id: string | null) {
  if (!id) return '未分类'
  return categories.value.find((category) => category.id === id)?.name || '分类不可用'
}

function openCreateForm(event?: Event) {
  captureDialogTrigger(event)
  if (!canCreate.value) {
    toast.warning('请先补充可用账户和分类')
    return
  }
  createErrors.value = {}
  createError.value = ''
  form.value = {
    name: '',
    type: 'expense',
    amount: '',
    account_id: activeAccounts.value[0]?.id || '',
    category_id: categories.value.find((category) => category.type === 'expense')?.id || '',
    remark: '',
  }
  showCreate.value = true
}

function changeType(type: string) {
  if (type !== 'expense' && type !== 'income') return
  form.value.type = type
  form.value.category_id = categories.value.find((category) => category.type === type)?.id || ''
}

async function createTemplate() {
  if (submitting.value || composing.value || identity.value.userId === null) return
  const amount = Number(form.value.amount || 0)
  createErrors.value = {}
  if (!form.value.name.trim()) createErrors.value.name = '请输入模板名称'
  if (!Number.isFinite(amount) || amount < 0) createErrors.value.amount = '请输入有效金额'
  if (!form.value.account_id) createErrors.value.account_id = '请选择账户'
  if (!form.value.category_id) createErrors.value.category_id = '请选择分类'
  if (Object.keys(createErrors.value).length) {
    await focusFormError('template-create-form', createErrors.value)
    return
  }
  createError.value = ''
  submitting.value = true
  try {
    await templateCommands.create({ ...identity.value }, {
      name: form.value.name.trim(),
      type: form.value.type,
      amount,
      account_id: form.value.account_id,
      category_id: form.value.category_id,
      remark: form.value.remark.trim(),
    })
    showCreate.value = false
    toast.success('模板已保存')
  } catch (error: any) {
    createError.value = error.message || '模板保存失败'
    toast.error(createError.value)
  } finally {
    submitting.value = false
  }
}

async function openApply(template: Pick<QuickTemplate, 'id' | 'name' | 'amount'>, event?: Event) {
  captureDialogTrigger(event)
  applyErrors.value = {}
  const existingPending = pendingApply.value?.kind === 'template' ? pendingApply.value : null
  applyingTemplate.value = existingPending
    ? { id: existingPending.templateID, name: existingPending.templateName, amount: existingPending.payload.amount || 0 }
    : template
  const expectedId = applyingTemplate.value.id
  applyForm.value = existingPending ? pendingTemplateForm(existingPending) : {
    amount: template.amount > 0 ? String(template.amount) : '',
    transaction_date: dayjs().format('YYYY-MM-DDTHH:mm'),
  }
  await applyWrite.restore()
  await nextTick()
  if (!applyLocked.value && applyingTemplate.value?.id === expectedId) applyAmount.value?.focus()
}

async function applyTemplate() {
  if (submitting.value || applying.value || composing.value) return
  applyErrors.value = {}
  if (!pendingApply.value) {
    const amount = Number(applyForm.value.amount)
    if (!Number.isFinite(amount) || amount <= 0) applyErrors.value.amount = '请输入大于 0 的金额'
    if (!applyForm.value.transaction_date || !dayjs(applyForm.value.transaction_date).isValid()) applyErrors.value.transaction_date = '请选择有效日期'
    if (Object.keys(applyErrors.value).length) {
      await focusFormError('template-apply-form', applyErrors.value)
      return
    }
  }
  const result = await applyWrite.submit(() => {
    const template = applyingTemplate.value
    const amount = Number(applyForm.value.amount)
    if (!template || !Number.isFinite(amount) || amount <= 0) throw Error('请输入大于 0 的金额')
    if (!dayjs(applyForm.value.transaction_date).isValid()) throw Error('请选择有效日期')
    return { kind: 'template', templateID: template.id, templateName: template.name,
      payload: { amount, transaction_date: toLedgerInstant(applyForm.value.transaction_date) } }
  })
  if (result === 'success') {
    applyingTemplate.value = null
    toast.success('已按模板记账')
    await templateQuery.refetch()
  } else if (result === 'error') toast.error(applyError.value)
}

function resumeApply(event?: Event) {
  const pending = pendingApply.value
  if (pending?.kind === 'template') {
    void openApply({ id: pending.templateID, name: pending.templateName, amount: pending.payload.amount || 0 }, event)
  }
}

function finishApplyConfirmation() {
  if (applyWrite.finishConfirmation()) applyingTemplate.value = null
}

async function deleteTemplate() {
  const template = deletingTemplate.value
  if (!template || submitting.value) return
  deleteError.value = ''
  submitting.value = true
  try {
    await templateCommands.delete({ ...identity.value }, template.id)
    deletingTemplate.value = null
    toast.success('模板已删除')
  } catch (error: any) {
    deleteError.value = error.message || '模板删除失败'
    toast.error(deleteError.value)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <FinancePage title="快捷模板" :context="`${templates.length} 个模板`" :icon="Bookmark" tone="orange">
    <template #actions><button ref="dialogFallback" type="button" aria-label="添加模板" :class="uiFinanceIconButton" :disabled="!canCreate" @click="openCreateForm"><Plus :size="20" /></button></template>

    <section class="finance-card mb-3 min-w-0 p-3">
      <button type="button" class="flex min-h-11 w-full flex-wrap items-center gap-2 text-left" :aria-expanded="recurringOpen"
        :disabled="identity.userId === null" @click="recurringOpen = !recurringOpen">
        <Clock3 :size="19" class="text-(--ledger-action)" /><span :class="uiStrongText">周期账单</span>
        <span class="ml-auto text-sm text-(--ledger-action)">{{ recurringOpen ? '收起' : '查看待处理与管理' }}</span>
      </button>
      <RecurringPanel v-if="recurringOpen" :key="JSON.stringify(identity)" :accounts="activeAccounts" :categories="categories" />
    </section>

    <div ref="templateList" role="region" aria-label="快捷模板列表" tabindex="-1" class="space-y-3 focus-visible:outline-2 focus-visible:outline-(--ledger-focus-ring) focus-visible:outline-offset-4">
      <div v-if="pendingApply || applyError" v-show="!applyingTemplate" :class="warningClass" role="status">
        <p>{{ pendingApply ? '有一笔模板记账待确认，请先恢复原操作。' : applyError }}</p>
        <button v-if="pendingApply" :class="uiSmallPrimaryButton" @click="resumeApply">继续确认模板记账</button>
        <button v-else :class="uiSmallPrimaryButton" :disabled="restoringApply" @click="applyWrite.restore">重新读取确认记录</button>
      </div>
      <div v-if="missingPrerequisites" :class="warningClass" role="status">
        创建模板需要至少一个可用账户和对应的收支分类。
      </div>
      <div v-if="loadError || retryingLoad" :class="uiLargeEmptyPanel">
        <p role="status" class="text-sm text-(--ledger-error-text)">{{ retryingLoad ? '正在重新加载模板…' : '模板加载失败' }}</p>
        <button :class="uiSmallPrimaryButton" :disabled="loading || retryingLoad" :aria-busy="retryingLoad || undefined" @click="retryWithFocus($event, loadData, () => templateList)">{{ retryingLoad ? '重新加载中…' : '重新加载' }}</button>
      </div>
      <div v-else-if="loading" role="status" class="py-20 text-center text-sm text-(--ledger-text-secondary)">正在加载模板...</div>
      <div v-else-if="templates.length === 0" :class="uiEmptyPanel">
        <div class="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-(--ledger-card-radius) bg-(--ledger-action-subtle) text-(--ledger-action)"><Bolt :size="28" /></div>
        <h2 :class="uiStrongText">还没有快捷模板</h2>
        <p :class="uiBodyBelow">把常用收支保存下来，使用时仍可修改金额和日期。</p>
        <button :class="uiSmallPrimaryButton" :disabled="!canCreate" @click="openCreateForm">创建模板</button>
      </div>
      <template v-else>
        <article
          v-for="template in templates"
          :key="template.id"
          class="finance-card min-w-0 p-4"
        >
        <div class="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,auto)]">
          <div class="row-span-2 bg-(--ledger-surface-subtle) sm:row-span-1" :class="[uiIconTile, template.type === 'expense' ? 'text-(--ledger-expense)' : 'text-(--ledger-income)']"><Bolt :size="21" /></div>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="min-w-0 [overflow-wrap:anywhere]" :class="uiStrongText">{{ template.name }}</h2>
              <span class="shrink-0 rounded-full bg-(--ledger-surface-subtle) px-2 py-0.5 text-xs" :class="template.type === 'expense' ? 'text-(--ledger-expense)' : 'text-(--ledger-income)'">{{ template.type === 'expense' ? '支出' : '收入' }}</span>
            </div>
            <p class="[overflow-wrap:anywhere]" :class="uiBodyBelow">{{ accountName(template.account_id) }} · {{ categoryName(template.category_id) }}</p>
            <p v-if="template.remark" class="mt-1 text-xs text-(--ledger-text-secondary) [overflow-wrap:anywhere]">{{ template.remark }}</p>
          </div>
          <div class="col-start-2 min-w-0 sm:col-start-3 sm:text-right">
            <div class="font-nums text-lg font-bold [overflow-wrap:anywhere]" :class="template.amount > 0 ? template.type === 'expense' ? 'text-(--ledger-expense)' : 'text-(--ledger-income)' : 'text-(--ledger-text-secondary)'">{{ template.amount > 0 ? `¥${template.amount.toFixed(2)}` : '可变金额' }}</div>
            <div class="mt-1 text-xs text-(--ledger-text-secondary)">使用 {{ template.used_count }} 次</div>
          </div>
        </div>
        <div class="mt-4 grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-t border-(--ledger-divider) pt-3">
          <button :class="uiSubtleFormButton" :disabled="submitting" @click="openApply(template, $event)">使用模板</button>
          <button :class="deleteIconClass" :disabled="submitting" :aria-label="`删除模板 ${template.name}`" @click="captureDialogTrigger($event); deletingTemplate = template"><Trash2 :size="17" /></button>
        </div>
        </article>
      </template>
    </div>

    <AppDialog v-if="showCreate" title="创建快捷模板" :busy="submitting" :return-focus="dialogTrigger" :fallback-focus="dialogFallback" sheet @close="(submitting) || (showCreate = false)">
      <form id="template-create-form" novalidate @submit.prevent="createTemplate"
        @compositionstart="composing = true" @compositionend="composing = false" @keydown.enter.capture="guardComposition">
      <fieldset :disabled="submitting" :class="uiPlainFieldset"><div class="space-y-4">
            <SelectionControl :model-value="form.type" label="模板收支类型" :options="[{value:'expense',label:'支出'},{value:'income',label:'收入'}]" :disabled="submitting" solid @update:model-value="changeType" />
            <label class="block"><span :class="captionTightClass">模板名称</span><input name="name" aria-label="模板名称" :style="uiControlBounds" v-model="form.name" maxlength="100" :aria-invalid="!!createErrors.name || undefined" :aria-describedby="createErrors.name ? 'template-create-name-error' : undefined" :class="inputSoftClass" placeholder="例如：工作日午餐" /></label>
            <label class="block"><span :class="captionTightClass">默认金额</span><input name="amount" aria-label="默认金额" :style="uiControlBounds" v-model="form.amount" type="number" min="0" step="0.01" :aria-invalid="!!createErrors.amount || undefined" :aria-describedby="createErrors.amount ? 'template-create-amount-error' : undefined" :class="inputSoftClass" placeholder="0 表示使用时填写" /></label>
            <label class="block"><span :class="captionTightClass">账户</span><select name="account_id" aria-label="账户" :style="uiControlBounds" v-model="form.account_id" :aria-invalid="!!createErrors.account_id || undefined" :aria-describedby="createErrors.account_id ? 'template-create-account_id-error' : undefined" :class="inputSoftClass"><option v-for="account in activeAccounts" :key="account.id" :value="account.id">{{ account.name }}</option></select></label>
            <label class="block"><span :class="captionTightClass">分类</span><select name="category_id" aria-label="分类" :style="uiControlBounds" v-model="form.category_id" :aria-invalid="!!createErrors.category_id || undefined" :aria-describedby="createErrors.category_id ? 'template-create-category_id-error' : undefined" :class="inputSoftClass"><option v-for="category in filteredCategories" :key="category.id" :value="category.id">{{ category.name }}</option></select></label>
            <label class="block"><span :class="captionTightClass">备注</span><input name="remark" aria-label="备注" :style="uiControlBounds" v-model="form.remark" :class="inputSoftClass" placeholder="选填" /></label>

          </div>
      </fieldset>
      <p v-for="(message, field) in createErrors" :id="`template-create-${field}-error`" :key="field" role="alert" :class="uiFinanceFormError">{{ message }}</p>
      <p v-if="createError" role="alert" class="finance-notice is-error mt-4 p-3 text-sm">{{ createError }}</p>
      </form>
      <template #footer><button type="submit" form="template-create-form" :class="uiWidePrimaryButton" :disabled="submitting" :aria-busy="submitting || undefined">{{ submitting ? '保存中...' : '保存模板' }}</button></template>
    </AppDialog>

    <AppDialog v-if="applyingTemplate" :title="`使用「${applyingTemplate.name}」`" :busy="applying" :return-focus="dialogTrigger" :fallback-focus="dialogFallback" sheet @close="applying || (applyingTemplate = null)">
      <p v-if="applyError" role="alert" class="mb-4 wrap-anywhere" :class="warningClass">{{ applyError }}</p>
      <form id="template-apply-form" novalidate @submit.prevent="applyTemplate"
        @compositionstart="composing = true" @compositionend="composing = false" @keydown.enter.capture="guardComposition">
      <fieldset :disabled="applyLocked" :class="uiPlainFieldset">
          <p role="status" class="mb-5 text-sm text-(--ledger-text-secondary)">{{ restoringApply ? '正在读取确认记录…' : applying ? '正在确认记账结果…' : pendingApply ? '以下是上次提交的原内容，确认完成前不可修改。' : '确认金额和日期后才会写入账本。' }}</p>
          <div class="space-y-4">
            <label class="block"><span :class="captionTightClass">金额（元）</span>
              <input ref="applyAmount" name="amount" aria-label="金额" :style="uiControlBounds" v-model="applyForm.amount"
                type="number" min="0.01" step="0.01" inputmode="decimal" enterkeyhint="done" placeholder="0.00"
                :aria-invalid="!!applyErrors.amount || undefined" :aria-describedby="applyErrors.amount ? 'template-apply-amount-error' : undefined"
                :class="inputSoftClass" class="apply-amount" />
            </label>
            <label class="block"><span class="mb-1.5 flex items-center gap-1 text-[13px] font-medium text-(--ledger-text-secondary)"><Clock3 :size="13" />日期时间</span><input name="transaction_date" aria-label="日期时间" :style="uiControlBounds" v-model="applyForm.transaction_date" type="datetime-local" :aria-invalid="!!applyErrors.transaction_date || undefined" :aria-describedby="applyErrors.transaction_date ? 'template-apply-transaction_date-error' : undefined" :class="inputSoftClass" /></label>

          </div>
      </fieldset>
      <p v-for="(message, field) in applyErrors" :id="`template-apply-${field}-error`" :key="field" role="alert" :class="uiFinanceFormError">{{ message }}</p>
      </form>
      <template #footer>
        <button v-if="applyTerminal" :class="uiSubtleFormButton" :disabled="applying" @click="finishApplyConfirmation">结束本次确认</button>
        <button v-if="!applyReady && !restoringApply" :class="uiWidePrimaryButton" @click="applyWrite.restore">重新读取确认记录</button>
        <button v-else type="submit" form="template-apply-form" :class="uiWidePrimaryButton" :disabled="applying || !applyReady || submitting" :aria-busy="restoringApply || applying || undefined">{{ restoringApply ? '正在恢复…' : applying ? '确认中…' : pendingApply ? '重试确认结果' : '确认记账' }}</button>
      </template>
    </AppDialog>

    <AppDialog v-if="deletingTemplate" :title="`删除「${deletingTemplate.name}」？`" :busy="submitting" :return-focus="dialogTrigger" :fallback-focus="dialogFallback" sheet @close="(submitting) || (deletingTemplate = null)">
      <fieldset :disabled="submitting" :class="uiPlainFieldset"><p :class="uiHintAfter">已按模板创建的交易不会受影响。</p>
      </fieldset>
      <p v-if="deleteError" role="alert" class="finance-notice is-error mt-4 p-3 text-sm">{{ deleteError }}</p>
      <template #footer><button :class="uiSubtleFormButton" @click="deletingTemplate = null" :disabled="submitting">取消</button><button :class="uiDangerFormButton" :disabled="submitting" :aria-busy="submitting || undefined" @click="deleteTemplate">{{ submitting ? '删除中…' : '删除' }}</button></template>
    </AppDialog>
  </FinancePage>
</template>

<style scoped>
#template-apply-form .apply-amount { min-height: 4rem; height: auto; font-size: clamp(1.5rem, 6vw, 2rem); font-weight: 600; line-height: 1.35; font-variant-numeric: tabular-nums; }
</style>
