import { computed, onScopeDispose, ref, watch } from 'vue'
import { useQueryClient } from '@tanstack/vue-query'
import type { Budget, BudgetMonthMetadata, BudgetRevisionRequest } from './api'
import type { Category } from '@/modules/classification'
import type { FamilyMember } from '@/modules/family'
import { toast } from '@/composables/useToast'
import { createFormSubmission } from '@/utils/formSubmission'
import { useQueryIdentity } from '@/platform/query'
import { saveBudgetRevision } from './commands'
import { budgetQueries } from './queries'
import { createBudgetEditorSchema, exactBudgetAmount, type BudgetMode } from './schema'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'

export type { BudgetMode } from './schema'

export interface BudgetEditorTarget {
  mode: BudgetMode
  budget: Budget | null
  action?: 'stop'
}

export interface BudgetEditorOptions {
  target: BudgetEditorTarget
  categories: Category[]
  categoryBudgets: Budget[]
  members: FamilyMember[]
  memberBudgets?: Budget[]
  metadata?: BudgetMonthMetadata
}

export function availableBudgetCategories(categories: Category[], budgets: Budget[], editingCategoryId?: string | null) {
  const usedIds = new Set(budgets.map(budget => budget.category_id))
  if (editingCategoryId) usedIds.delete(editingCategoryId)
  return categories.filter(category => category.type === 'expense' && !usedIds.has(category.id))
}

// One mounted editor owns one draft and submission; closing it invalidates late responses.
export function useBudgetEditor(options: BudgetEditorOptions, onSaved: () => void) {
  const identity = useQueryIdentity()
  const owner = identity.value
  const client = useQueryClient()
  const { mode, budget } = options.target
  const availableCategories = computed(() => availableBudgetCategories(options.categories, options.categoryBudgets, budget?.category_id))
  const expenseCategories = computed(() => options.categories.filter(category => category.type === 'expense'))
  const enabledMembers = computed(() => options.members.filter(member => member.is_enabled))
  const stopping = options.target.action === 'stop'
  const title = computed(() => stopping ? '停用预算' : mode === 'total' ? '设置总预算'
    : mode === 'member' ? budget ? '编辑成员预算' : '添加成员预算'
      : budget ? '编辑分类预算' : '添加分类预算')
  const form = ref({
    amount: budget?.amount?.toString() || '',
    categoryId: budget?.category_id || (mode === 'category' ? availableCategories.value[0]?.id || '' : ''),
    memberId: mode === 'member' ? budget?.member_id || enabledMembers.value[0]?.id || '' : '',
    effectiveMonth: options.metadata?.month === options.metadata?.next_month
      ? options.metadata?.next_month || '' : options.metadata?.current_month || '',
    alertThreshold: budget?.alert_threshold || 80
  })
  const pendingRequest = ref<BudgetRevisionRequest | null>(null)
  const conflictReason = ref<'stale' | 'existing' | null>(null)
  const conflicted = computed(() => conflictReason.value !== null)
  const conflictDraft = ref<typeof form.value | null>(null)
  const latestBudget = ref<Budget | null>(null)
  const latestMetadata = ref<BudgetMonthMetadata>()
  const latestLoaded = ref(false)
  const conflictError = ref('')
  const reviewedRevision = ref<number | null>(null)
  const editorMetadata = computed(() => latestMetadata.value ?? options.metadata)
  const scopeLocked = computed(() => !!budget || conflictDraft.value !== null)
  const draftLocked = computed(() => saving.value || pendingRequest.value !== null || conflicted.value)
  const effectiveMonths = computed(() => editorMetadata.value
    ? [...new Set([editorMetadata.value.current_month, editorMetadata.value.next_month,
      ...(conflictDraft.value ? [conflictDraft.value.effectiveMonth] : [])])] : [])
  const schema = createBudgetEditorSchema(() => ({
    mode, stopping, metadata: editorMetadata.value, retrying: pendingRequest.value !== null,
  }))
  const submission = createFormSubmission()
  const reloadSubmission = createFormSubmission()
  const saving = submission.saving
  const reloading = reloadSubmission.saving
  function resetSubmissions() {
    submission.reset()
    reloadSubmission.reset()
  }
  onScopeDispose(resetSubmissions)
  watch(identity, resetSubmissions, { flush: 'sync' })

  function requireReview(reason: 'existing' | 'stale') {
    conflictDraft.value = { ...form.value }
    reviewedRevision.value = null
    latestLoaded.value = false
    latestBudget.value = null
    conflictError.value = ''
    conflictReason.value = reason
  }

  async function reloadLatest() {
    if (!conflicted.value || !conflictDraft.value || saving.value || identity.value !== owner) return
    const current = reloadSubmission.begin()
    if (!current) return
    latestLoaded.value = false
    conflictError.value = ''
    try {
      const result = await client.fetchQuery({
        ...budgetQueries.list(owner, conflictDraft.value.effectiveMonth),
        staleTime: 0,
      })
      if (!current.isCurrent()) return
      if (result.metadata?.contract_version !== 1) throw Error('最新预算暂不支持按生效月保存，请稍后重试。')
      const draft = conflictDraft.value
      if (result.metadata.month !== draft.effectiveMonth) throw Error('返回的预算月份与生效月不符，请重新加载。')
      const latest = mode === 'total' ? result.total_budget
        : (mode === 'member' ? result.member_budgets : result.category_budgets)
          .find(row => (row.category_id || '') === draft.categoryId && (row.member_id || '') === draft.memberId)
      if (!latest || !Number.isSafeInteger(latest.latest_revision) || Number(latest.latest_revision) < 0) {
        throw Error('未能安全读取该预算的最新版本，原输入仍保留，请重新加载。')
      }
      latestBudget.value = latest
      latestMetadata.value = result.metadata
      latestLoaded.value = true
    } catch (error) {
      if (current.isCurrent()) conflictError.value = error instanceof Error ? error.message : '最新预算加载失败，原输入仍保留。'
    } finally {
      current.finish()
    }
  }

  function resumeEditing() {
    if (!conflicted.value || !latestLoaded.value || reloading.value || !latestBudget.value || identity.value !== owner) return
    reviewedRevision.value = latestBudget.value.latest_revision!
    conflictReason.value = null
  }

  async function submitForm() {
    if (saving.value) return
    if (conflicted.value) return
    if (identity.value !== owner) {
      toast.warning('会话已变化，请重新打开预算编辑器')
      return
    }
    if (!pendingRequest.value) {
      if (conflictDraft.value && (form.value.categoryId !== conflictDraft.value.categoryId || form.value.memberId !== conflictDraft.value.memberId)) {
        toast.warning('请保留刚核对的预算范围；其他预算请重新打开编辑。')
        return
      }
      const validation = schema.safeParse(form.value)
      if (!validation.success) {
        toast.warning(validation.error.issues[0]!.message)
        return
      }
      const amount = stopping ? 0 : exactBudgetAmount(form.value.amount)!
      const threshold = Number(form.value.alertThreshold)
      const scopes = mode === 'member' ? options.memberBudgets : options.categoryBudgets
      // One revision can cover different allowances in different months.
      const changedMonth = !budget && conflictDraft.value && conflictDraft.value.effectiveMonth !== form.value.effectiveMonth
      const existingScope = !budget && reviewedRevision.value === null && scopes?.some(row =>
        (row.category_id || '') === form.value.categoryId && (row.member_id || '') === form.value.memberId)
      if (changedMonth || existingScope) {
        requireReview('existing')
        toast.warning(changedMonth ? '生效月份已更改，请重新核对该月额度。' : '该范围已有预算，请核对当前额度后再编辑。')
        return
      }
      const expected = reviewedRevision.value ?? budget?.latest_revision ?? 0
      if (!Number.isSafeInteger(expected) || expected < 0) {
        toast.warning('预算版本无法安全读取，请重新加载')
        return
      }
      pendingRequest.value = {
        ...(mode !== 'total' && form.value.categoryId ? { category_id: form.value.categoryId } : {}),
        ...(mode === 'member' ? { member_id: form.value.memberId } : {}),
        amount, alert_threshold: threshold, effective_month: form.value.effectiveMonth,
        expected_revision: expected, is_active: !stopping
      }
    }
    const current = submission.begin()
    if (!current) return
    try {
      await saveBudgetRevision(owner, { ...pendingRequest.value }, client)
      if (!current.isCurrent()) return
      pendingRequest.value = null
      toast.success(stopping ? '预算停用规则已保存' : mode === 'total' ? '总预算已保存' : mode === 'member' ? '成员预算已保存' : '分类预算已保存')
      onSaved()
    } catch (error: any) {
      if (current.isCurrent()) {
        if (!(error instanceof SessionUnavailableError) && error.status === 409) {
          pendingRequest.value = null
          requireReview('stale')
          toast.error('预算规则已变更，原输入已保留，请加载最新版核对。')
        } else {
          if (!(error instanceof SessionUnavailableError) && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)) pendingRequest.value = null
          toast.error(error.message || '保存失败')
        }
      }
    } finally {
      current.finish()
    }
  }

  return {
    title, form, schema, saving, stopping, pendingRequest, conflicted, conflictReason, draftLocked, effectiveMonths,
    conflictDraft, latestBudget, latestLoaded, conflictError, reloading, scopeLocked, editorMetadata, reloadLatest, resumeEditing,
    availableCategories, expenseCategories, enabledMembers, submitForm
  }
}
