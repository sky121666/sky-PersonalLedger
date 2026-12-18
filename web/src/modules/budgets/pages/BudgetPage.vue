<script setup lang="ts">
import {
  uiFinanceIconButton,
  uiFinanceCard,
  uiRowGap3,
  uiStrongText,
  uiFinanceHint,
  uiFinanceMetric,
  uiFinanceSubtleButton,
  uiFinancePrimaryButton,
  uiAlignedCardHeading,
  uiFinanceMuted,
  uiMiniProgress,
  uiProgressFill,
  uiEmptyMessage
} from '@/design-system/uiClasses'
import FinancePage from '@/design-system/components/FinancePage.vue'
import ContinuityLink from '@/platform/router/ContinuityLink.vue'
import { ref, computed, watch } from 'vue'
import { Plus, Pause, Edit2, Target, AlertCircle, Users } from '@lucide/vue'
import DynamicIcon from '@/design-system/icons/DynamicIcon.vue'
import { BudgetEditorDialog, useBudgetData, availableBudgetCategories, type Budget, type BudgetEditorTarget, type BudgetMode } from '@/modules/budgets'
import { classificationToneStyle } from '@/modules/classification'
import {
  budgetPresentation, currentMonthProgress, dailyAvailable, formatBudgetMoney,
  getProgressColor, hasBudgetProgress, progressValue, sortCategoryBudgets, thresholdReached,
  type BudgetPresentation,
} from '../budgetPresentation'
import { restoreAnalysisMonth, useAnalysisMonth } from '@/composables/useAnalysisMonth'
import { transactionDrilldown } from '@/modules/transactions'
import { useQueryIdentity } from '@/platform/query'
import { retryWithFocus } from '@/design-system/retryFocus'
import { continuityName } from '@/design-system/continuity'

const month = useAnalysisMonth()
const {
  loading, loadFailed, totalBudget, categoryBudgets, memberBudgets,
  categories, familyMembers, membersLoadFailed, metadata, loadData
} = useBudgetData(month)
const editorTarget = ref<BudgetEditorTarget | null>(null)
watch(useQueryIdentity(), () => { editorTarget.value = null }, { flush: 'sync' })
const dialogTrigger = ref<HTMLElement | null>(null)
const contentRegion = ref<HTMLElement | null>(null)
const availableCategories = computed(() => availableBudgetCategories(categories.value, categoryBudgets.value))
const enabledFamilyMembers = computed(() => familyMembers.value.filter(member => member.is_enabled))
const orderedCategoryBudgets = computed(() => sortCategoryBudgets(categoryBudgets.value))
const totalView = computed(() => budgetPresentation(totalBudget.value))
const monthProgress = computed(() => currentMonthProgress(month.value, metadata.value))
const todayAvailable = computed(() => {
  if (totalView.value.remaining !== 'remaining' || !totalBudget.value) return null
  return dailyAvailable(totalBudget.value.remaining, monthProgress.value?.remainingDays)
})
// Only a still-usable budget can be near its limit; exactly used-up and
// overspent states are already described by the remaining amount itself.
const totalNear = computed(() => {
  const budget = totalBudget.value
  if (!budget || totalView.value.remaining !== 'remaining') return false
  return thresholdReached(budget)
})

interface BudgetRow {
  budget: Budget
  view: BudgetPresentation
  near: boolean
}

/** Format each row once so render, alert and progress checks share the view. */
function toRows(budgets: Budget[]): BudgetRow[] {
  return budgets.map(budget => {
    const view = budgetPresentation(budget)
    return {
      budget, view,
      near: view.remaining === 'remaining' && thresholdReached(budget),
    }
  })
}
const memberRows = computed(() => toRows(memberBudgets.value))
const categoryRows = computed(() => toRows(orderedCategoryBudgets.value))

const formatMoney = formatBudgetMoney

function openEditor(mode: BudgetMode, budget: Budget | null, event: Event, action?: 'stop') {
  if (loading.value || loadFailed.value || (mode === 'member' && membersLoadFailed.value)) return
  if (event.currentTarget instanceof HTMLElement) dialogTrigger.value = event.currentTarget
  editorTarget.value = { mode, budget, action }
}

function budgetSaved() {
  editorTarget.value = null
}

function categoryOf(catId: string | null | undefined) {
  return categories.value.find(category => category.id === catId)
}

function getCategoryIcon(catId: string | null | undefined) {
  return categoryOf(catId)?.icon || '📦'
}

function getCategoryTone(catId: string | null | undefined) {
  return classificationToneStyle('category', catId || 'uncategorized', categoryOf(catId)?.color)
}

function valueToneClass(tone: string) {
  if (tone === 'positive') return 'text-(--ledger-action)'
  if (tone === 'negative') return 'text-(--ledger-error-text)'
  if (tone === 'unknown') return 'text-(--ledger-unknown)'
  return 'text-(--ledger-text-secondary)'
}

function chipToneClass(chip: string | null) {
  if (chip === '试算') return 'is-warning'
  return 'is-muted'
}
</script>

<template>
  <FinancePage title="预算管理" :icon="Target" tone="green" :continuity-name="continuityName('page', 'budget')">
    <template #actions><input v-model="month" @change="restoreAnalysisMonth($event, month)" @blur="restoreAnalysisMonth($event, month)" type="month" aria-label="预算月份" class="finance-input max-w-[160px]" /><button type="button" aria-label="添加分类预算" :class="uiFinanceIconButton" :disabled="loading || loadFailed || availableCategories.length === 0" @click="openEditor('category', null, $event)"><Plus :size="20" /></button></template>

    <div class="budget-basis">
      <details>
        <summary>预算说明</summary>
        <p :class="uiFinanceHint">已用金额按所选月的消费贡献计算；剩余金额以服务端记录为准。</p>
        <p :class="uiFinanceHint">额度按已记录的生效月解析，未记录的旧月不补造历史；试算额度不是该月记录，停用的预算不再计算额度。</p>
        <p v-if="totalBudget?.scope_basis === 'recorded' && totalBudget.effective_month" :class="uiFinanceHint">总预算自 {{ totalBudget.effective_month }} 起生效</p>
        <p v-if="totalView.hint" :class="uiFinanceHint">{{ totalView.hint }}</p>
        <p v-if="metadata" :class="uiFinanceHint">月份沿用服务端时间边界（{{ metadata.month_timezone }}，UTC{{ metadata.month_utc_offset_seconds >= 0 ? '+' : '' }}{{ metadata.month_utc_offset_seconds / 3600 }}）。</p>
      </details>
    </div>
    <div ref="contentRegion" role="region" aria-label="预算内容" tabindex="-1" class="space-y-5">
      <!-- Total Budget Card -->
      <div :class="uiFinanceCard">
        <div class="budget-card-heading mb-4">
          <div :class="uiRowGap3" class="budget-heading-label">
            <div class="budget-icon-tile w-11 h-11">
              <Target :size="20" />
            </div>
            <div class="budget-label">
              <div :class="uiStrongText" class="budget-title-line">
                月度总预算
                <span v-if="totalView.chip" class="budget-state-chip" :class="chipToneClass(totalView.chip)">{{ totalView.chip }}</span>
              </div>
            </div>
          </div>
          <div class="budget-row-actions"><button
            type="button"
            class="budget-edit-button"
            :class="uiFinanceSubtleButton"
            :disabled="loading || loadFailed"
            @click="openEditor('total', totalBudget, $event)"
          >
            {{ totalBudget ? '修改' : '设置' }}
          </button>
          <button v-if="totalBudget && totalBudget.scope_basis !== 'inactive'" type="button" :class="uiFinanceSubtleButton" :disabled="loading || loadFailed" @click="openEditor('total', totalBudget, $event, 'stop')">停用</button></div>
        </div>

        <p v-if="loading" role="status" :class="uiEmptyMessage">正在加载预算…</p>
        <p v-else-if="loadFailed" class="finance-notice is-error p-3">暂时无法读取总预算</p>
        <div v-else-if="totalBudget">
          <div class="budget-total-metrics mb-3">
            <div class="budget-total-allowance">
              <div class="finance-muted mb-1">预算金额</div>
              <div class="budget-total-amount text-3xl font-bold text-(--ledger-text) font-nums">{{ totalView.amountText }}</div>
            </div>
            <div class="budget-total-usage text-right">
              <div class="text-xl font-bold font-nums" :class="valueToneClass(totalView.tone)">{{ totalView.remainingText }}</div>
            </div>
          </div>

          <div v-if="hasBudgetProgress(totalBudget)" class="budget-progress-wrap">
            <div role="progressbar" aria-label="月度总预算使用率" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="progressValue(totalBudget.percentage)" :aria-valuetext="`已使用 ${totalBudget.percentage}%`" class="budget-progress-track h-1.5 bg-(--ledger-line-subtle) rounded-full">
              <div :class="[uiProgressFill, getProgressColor(totalBudget)]" :style="{ width: `${progressValue(totalBudget.percentage)}%` }"></div>
            </div>
            <i v-if="monthProgress" class="budget-month-tick" :style="{ left: `${monthProgress.progressPercent}%` }" aria-hidden="true"></i>
          </div>

          <div :class="uiFinanceMetric" class="budget-metric">
            <ContinuityLink :continuity-name="continuityName('drilldown', 'all')" class="budget-spent-link" aria-label="查看总预算已用明细" :to="transactionDrilldown({ source: 'budgets', month })">已用 ¥{{ formatMoney(totalBudget.spent || 0) }} <span aria-hidden="true">›</span></ContinuityLink>
            <span v-if="monthProgress" class="budget-month-label">月进度 {{ monthProgress.progressPercent }}%</span>
            <span v-if="todayAvailable != null" class="budget-daily">日均可用 <strong class="font-nums">¥{{ formatMoney(todayAvailable) }}</strong></span>
          </div>

          <div v-if="totalNear" role="status" class="finance-notice mt-4 flex items-center gap-2 px-3 py-2 text-xs is-warning">
            <AlertCircle :size="14" class="shrink-0" aria-hidden="true" />
            <span>接近预算上限</span>
          </div>
        </div>

        <div v-else class="text-center py-4 text-(--ledger-text-secondary)">
          <p class="text-sm mb-3">暂未设置月度总预算</p>
          <button type="button" :class="uiFinanceSubtleButton" @click="openEditor('total', totalBudget, $event)">立即设置</button>
        </div>
      </div>

      <!-- Member Budgets -->
      <div>
        <div v-if="memberBudgets.length || membersLoadFailed || loadFailed || loading" class="budget-section-head is-member">
          <h2 class="budget-section-title">家庭成员预算</h2>
          <button
            v-if="memberBudgets.length && enabledFamilyMembers.length && !membersLoadFailed && !loadFailed && !loading"
            type="button"
            class="budget-add-member"
            :class="uiFinancePrimaryButton"
            :disabled="enabledFamilyMembers.length === 0"
            @click="openEditor('member', null, $event)"
          >
            添加成员预算
          </button>
        </div>

        <p v-if="loading" role="status" class="finance-muted py-3">正在加载成员预算…</p>
        <div v-else-if="loadFailed" role="alert" class="finance-notice is-error budget-member-empty">
          <AlertCircle :size="22" aria-hidden="true" />
          <div><h3>预算加载失败</h3><p>暂时无法确认预算和成员状态，请重新加载。</p></div>
          <button type="button" :class="uiFinanceSubtleButton" @click="retryWithFocus($event, loadData, () => contentRegion)">重新加载预算</button>
        </div>
        <div v-else-if="membersLoadFailed" role="alert" class="finance-notice is-error budget-member-empty">
          <AlertCircle :size="22" aria-hidden="true" />
          <div><h3>成员加载失败</h3><p>暂时无法确认成员状态，请重新加载。</p></div>
          <button type="button" :class="uiFinanceSubtleButton" @click="retryWithFocus($event, loadData, () => contentRegion)">重新加载成员</button>
        </div>
        <div v-else-if="memberBudgets.length === 0" class="budget-member-add">
          <h2 class="budget-section-title">家庭成员预算</h2>
          <button v-if="enabledFamilyMembers.length" type="button" :class="uiFinanceSubtleButton" @click="openEditor('member', null, $event)"><Plus :size="14" aria-hidden="true" /> 添加成员预算</button>
          <template v-else>
            <span v-if="familyMembers.length" :class="uiFinanceMuted">暂无启用成员</span>
            <RouterLink to="/family" :class="uiFinanceSubtleButton"><Users :size="14" aria-hidden="true" /> {{ familyMembers.length ? '管理家庭成员' : '创建家庭成员' }}</RouterLink>
          </template>
        </div>
        <div v-else class="budget-member-list">
          <div v-for="row in memberRows" :key="row.budget.id" class="finance-card budget-row group">
            <div :class="uiAlignedCardHeading" class="budget-card-heading">
              <div class="budget-heading-label budget-label">
                <div class="budget-title-line">
                  <span class="budget-row-title">{{ row.budget.member_name || '家庭成员' }}</span>
                  <span v-if="row.view.chip" class="budget-state-chip" :class="chipToneClass(row.view.chip)">{{ row.view.chip }}</span>
                </div>
                <div :class="uiFinanceMuted">{{ row.budget.category_name || '总预算' }}<template v-if="row.view.allowance === 'recorded' || row.view.allowance === 'trial'"> · {{ row.view.amountText }}</template></div>
              </div>
              <div class="budget-row-actions">
                <button type="button" :aria-label="`编辑${row.budget.member_name || '家庭成员'}的${row.budget.category_name || '总预算'}`" :class="uiFinanceIconButton" @click="openEditor('member', row.budget, $event)"><Edit2 :size="14" /></button>
                <button type="button" v-if="row.budget.scope_basis !== 'inactive'" :aria-label="`停用${row.budget.member_name || '家庭成员'}的${row.budget.category_name || '总预算'}`" :class="uiFinanceIconButton" class="is-muted-action" @click="openEditor('member', row.budget, $event, 'stop')"><Pause :size="14" /></button>
              </div>
            </div>
            <div class="space-y-2">
              <div :class="uiFinanceMetric" class="budget-metric">
                <ContinuityLink :continuity-name="continuityName('drilldown', [row.budget.member_id, row.budget.category_id].filter(Boolean).join('-') || 'all')" class="budget-spent-link" :aria-label="`查看${row.budget.member_name || ''}${row.budget.category_name || '总预算'}已用明细`" :to="transactionDrilldown({ source: 'budgets', month, categoryId: row.budget.category_id, memberId: row.budget.member_id })">已用 ¥{{ formatMoney(row.budget.spent || 0) }} <span aria-hidden="true">›</span></ContinuityLink>
                <span class="font-bold" :class="valueToneClass(row.view.tone)">{{ row.view.remainingText }}</span>
              </div>
              <div v-if="hasBudgetProgress(row.budget)" :class="uiMiniProgress" role="progressbar" :aria-label="`${row.budget.member_name || '家庭成员'}的${row.budget.category_name ? `${row.budget.category_name}预算` : '总预算'}使用率`" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="progressValue(row.budget.percentage)" :aria-valuetext="`已使用 ${row.budget.percentage}%`">
                <div :class="[uiProgressFill, getProgressColor(row.budget)]" :style="{ width: `${progressValue(row.budget.percentage)}%` }"></div>
              </div>
              <span v-if="row.near" role="status" class="budget-row-alert"><AlertCircle :size="12" aria-hidden="true" /> 接近上限</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Category Budgets -->
      <div>
        <div class="budget-section-head">
          <h2 class="budget-section-title">分类预算</h2>
          <span :class="uiFinanceMuted">{{ categoryBudgets.length }} 个分类</span>
        </div>

        <div v-if="loading" :class="uiEmptyMessage">加载中...</div>

        <p v-else-if="loadFailed" class="finance-notice is-error p-3">暂时无法读取分类预算</p>
        <div v-else-if="categoryBudgets.length === 0" class="finance-card budget-empty">
          <h3>暂无分类预算</h3>
          <button type="button" v-if="availableCategories.length > 0" :class="uiFinancePrimaryButton" @click="openEditor('category', null, $event)">添加分类预算</button>
        </div>

        <div v-else class="budget-member-list">
          <div v-for="row in categoryRows" :key="row.budget.id" class="finance-card budget-row group">
            <div :class="uiAlignedCardHeading" class="budget-card-heading">
              <div :class="uiRowGap3" class="budget-heading-label">
                <div class="budget-icon-tile w-10 h-10 text-xl classification-tone" :style="getCategoryTone(row.budget.category_id)">
                  <DynamicIcon :icon="getCategoryIcon(row.budget.category_id)" :size="20" aria-hidden="true" />
                </div>
                <div class="budget-label">
                  <div class="budget-title-line">
                    <span class="budget-row-title">{{ row.budget.category_name }}</span>
                    <span v-if="row.view.chip" class="budget-state-chip" :class="chipToneClass(row.view.chip)">{{ row.view.chip }}</span>
                  </div>
                  <div v-if="row.view.allowance === 'recorded' || row.view.allowance === 'trial'" :class="uiFinanceMuted">{{ row.view.amountText }}</div>
                </div>
              </div>
              <div class="budget-row-actions">
                <button type="button" :aria-label="`编辑${row.budget.category_name}预算`" :class="uiFinanceIconButton" @click="openEditor('category', row.budget, $event)"><Edit2 :size="14" /></button>
                <button type="button" v-if="row.budget.scope_basis !== 'inactive'" :aria-label="`停用${row.budget.category_name}预算`" :class="uiFinanceIconButton" class="is-muted-action" @click="openEditor('category', row.budget, $event, 'stop')"><Pause :size="14" /></button>
              </div>
            </div>
            <div class="space-y-2">
              <div :class="uiFinanceMetric" class="budget-metric">
                <ContinuityLink :continuity-name="continuityName('drilldown', [row.budget.member_id, row.budget.category_id].filter(Boolean).join('-') || 'all')" class="budget-spent-link" :aria-label="`查看${row.budget.member_name || ''}${row.budget.category_name || '总预算'}已用明细`" :to="transactionDrilldown({ source: 'budgets', month, categoryId: row.budget.category_id, memberId: row.budget.member_id })">已用 ¥{{ formatMoney(row.budget.spent || 0) }} <span aria-hidden="true">›</span></ContinuityLink>
                <span class="font-bold" :class="valueToneClass(row.view.tone)">{{ row.view.remainingText }}</span>
              </div>
              <div v-if="hasBudgetProgress(row.budget)" :class="uiMiniProgress" role="progressbar" :aria-label="`${row.budget.category_name || '分类'}预算使用率`" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="progressValue(row.budget.percentage)" :aria-valuetext="`已使用 ${row.budget.percentage}%`">
                <div :class="[uiProgressFill, getProgressColor(row.budget)]" :style="{ width: `${progressValue(row.budget.percentage)}%` }"></div>
              </div>
              <span v-if="row.near" role="status" class="budget-row-alert"><AlertCircle :size="12" aria-hidden="true" /> 接近上限</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <BudgetEditorDialog
      v-if="editorTarget"
      :target="editorTarget"
      :categories="categories"
      :category-budgets="categoryBudgets"
      :member-budgets="memberBudgets"
      :members="familyMembers"
      :metadata="metadata"
      :return-focus="dialogTrigger"
      :fallback-focus="contentRegion"
      @close="editorTarget = null"
      @saved="budgetSaved"
    />

  </FinancePage>
</template>

<style src="../../classification/presentation.css"></style>

<style scoped>
.budget-basis { display: grid; gap: 5px; }
.budget-basis summary { width: fit-content; min-height: 32px; display: list-item; align-content: center; cursor: pointer; color: var(--ledger-text-secondary); font-size: 12px; }
.budget-basis details p { margin-top: 6px; }
.budget-basis summary:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 2px; border-radius: 4px; }
.budget-spent-link { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; min-width: 0; color: var(--ledger-link); border-radius: var(--ledger-control-radius); overflow-wrap: anywhere; }
.budget-spent-link:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 2px; }
.budget-spent-link:hover { text-decoration: underline; }
.budget-card-heading { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 12px; }
.budget-heading-label { flex: 1 1 180px; min-width: 0; }
.budget-label { min-width: 0; overflow-wrap: anywhere; }
.budget-title-line { display: flex; align-items: center; flex-wrap: wrap; gap: 0 8px; }
.budget-icon-tile { display: flex; flex: none; align-items: center; justify-content: center; border-radius: var(--ledger-control-radius); background: var(--ledger-surface-subtle); color: var(--ledger-text-secondary); }
.budget-total-metrics { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 12px 20px; }
.budget-total-allowance { flex: 1 1 120px; min-width: 0; }
.budget-total-amount { overflow-wrap: anywhere; }
.budget-total-usage { min-width: 0; max-width: 100%; margin-left: auto; overflow-wrap: anywhere; }
.budget-metric { flex-wrap: wrap; align-items: center; gap: 4px 12px; overflow-wrap: anywhere; }
.budget-metric > * { min-width: 0; max-width: 100%; }
.budget-progress-wrap { position: relative; margin: 4px 0; }
.budget-progress-track { overflow: hidden; }
.budget-month-tick { position: absolute; top: -4px; width: 2px; height: 14px; border-radius: 2px; background: var(--ledger-text); box-shadow: 0 0 0 1px var(--ledger-surface); transform: translateX(-50%); pointer-events: none; }
.budget-month-label { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--ledger-text-secondary); white-space: nowrap; }
.budget-month-label::before { content: ''; display: inline-block; width: 2px; height: 10px; border-radius: 2px; background: var(--ledger-text); }
.budget-daily { font-size: 12px; color: var(--ledger-text-secondary); }
.budget-row-alert { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--ledger-warning-text); }
.budget-state-chip { display: inline-flex; align-items: center; min-height: 18px; padding: 0 7px; border-radius: 999px; font-size: 11px; font-weight: 500; line-height: 18px; white-space: nowrap; }
.budget-state-chip.is-muted { color: var(--ledger-text-secondary); background: var(--ledger-surface-subtle); }
.budget-state-chip.is-warning { color: var(--ledger-warning-text); background: color-mix(in srgb, var(--ledger-warning-text) 12%, var(--ledger-surface)); }
.budget-member-empty { display: flex; align-items: center; gap: 14px; padding: 18px; }
.budget-member-empty > svg { flex: none; }
.budget-member-empty:not(.finance-notice) > svg { color: var(--ledger-text-secondary); }
.budget-member-empty > div { flex: 1; min-width: 0; }
.budget-member-empty h3 { font-size: 14px; font-weight: 600; }
.budget-member-empty p { margin-top: 5px; font-size: 13px; line-height: 1.65; }
.budget-member-empty:not(.finance-notice) p { color: var(--ledger-text-secondary); }
.budget-member-empty a { text-decoration: none; }
.budget-member-add { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; min-height: 44px; }
.budget-member-add > :is(a, button) { display: inline-flex; align-items: center; gap: 6px; }
.budget-section-title { font-size: 15px; line-height: 1.45; font-weight: 600; letter-spacing: -.012em; }
.budget-row { padding: 16px; }
.budget-section-head { display: flex; align-items: center; justify-content: space-between; gap: 14px; margin-bottom: 12px; }
.budget-section-head.is-member { flex-wrap: wrap; align-items: flex-start; }
.budget-member-list { display: flex; flex-direction: column; gap: 10px; }
.budget-row-actions { display: flex; flex: none; flex-wrap: wrap; max-width: 100%; margin-left: auto; gap: 4px; }
.budget-row-actions .is-muted-action { color: var(--ledger-text-secondary); }
.budget-row-title { color: var(--ledger-text); font-size: 14px; line-height: 1.5; font-weight: 550; overflow-wrap: anywhere; }
.budget-empty { padding: 32px 18px; text-align: center; }
.budget-empty h3 { color: var(--ledger-text); font-size: 15px; line-height: 1.5; font-weight: 600; margin-bottom: 14px; }
@media (max-width: 767px) {
  .budget-member-empty { flex-wrap: wrap; align-items: flex-start; }
  .budget-member-empty > div { flex-basis: calc(100% - 40px); }
  .budget-member-empty > :is(a,button) { margin-left: 36px; }
  .budget-row { padding: 15px 14px; }
  .budget-section-head.is-member .budget-add-member { width: 100%; }
}
</style>
