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
import { Plus, Trash2, Edit2, Target, AlertCircle, Users } from '@lucide/vue'
import DynamicIcon from '@/design-system/icons/DynamicIcon.vue'
import { BudgetEditorDialog, useBudgetData, availableBudgetCategories, budgetAllowanceKnown, type Budget, type BudgetEditorTarget, type BudgetMode } from '@/modules/budgets'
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

function openEditor(mode: BudgetMode, budget: Budget | null, event: Event, action?: 'stop') {
  if (loading.value || loadFailed.value || (mode === 'member' && membersLoadFailed.value)) return
  if (event.currentTarget instanceof HTMLElement) dialogTrigger.value = event.currentTarget
  editorTarget.value = { mode, budget, action }
}

function budgetSaved() {
  editorTarget.value = null
}

function formatMoney(val: number | null | undefined) {
  return val == null ? '未记录' : val.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

function basisLabel(budget: Budget) {
  switch (budget.scope_basis) {
    case 'recorded': return `${budget.effective_month || month.value} 起生效`
    case 'unknown': return '额度未记录 · 不计算剩余和使用率'
    case 'inactive': return '已停用 · 仍展示实际消费'
    default: return '按当前设置试算 · 不是该月额度记录'
  }
}

function hasBudgetProgress(budget: Budget): budget is Budget & { percentage: number } {
  return budgetAllowanceKnown(budget) && budget.percentage != null && Number.isFinite(budget.percentage)
}

function progressValue(percent: number) {
  return Math.max(0, Math.min(percent, 100))
}

function getPercentColor(percent: number) {
  if (percent >= 100) return 'bg-(--ledger-error-text)'
  if (percent >= 80) return 'bg-(--ledger-warning-text)'
  return 'bg-(--ledger-action)'
}

function getPercentTextColor(budget: Budget) {
  if (!hasBudgetProgress(budget)) return 'text-(--ledger-unknown)'
  if (budget.percentage >= 100) return 'text-(--ledger-error-text)'
  if (budget.percentage >= 80) return 'text-(--ledger-warning-text)'
  return 'text-(--ledger-action)'
}

function getCategoryIcon(catId: string | null | undefined) {
  if (!catId) return '📦'
  const cat = categories.value.find(c => c.id === catId)
  return cat?.icon || '📦'
}
</script>

<template>
  <FinancePage title="预算管理" :context="`${categoryBudgets.length} 个分类预算 · ${memberBudgets.length} 个成员预算`" :icon="Target" tone="green" :continuity-name="continuityName('page', 'budget')">
    <template #actions><input v-model="month" @change="restoreAnalysisMonth($event, month)" @blur="restoreAnalysisMonth($event, month)" type="month" aria-label="预算月份" class="finance-input max-w-[160px]" /><button type="button" aria-label="添加分类预算" :class="uiFinanceIconButton" :disabled="loading || loadFailed || availableCategories.length === 0" @click="openEditor('category', null, $event)"><Plus :size="20" /></button></template>

    <div class="budget-basis">
      <details>
        <summary>预算说明</summary>
        <p :class="uiFinanceHint">已用金额按所选月的消费贡献计算。</p>
        <p :class="uiFinanceHint">额度按已记录的生效月解析，未记录的旧月不补造历史；额度未记录时，不计算剩余和使用率。</p>
        <p v-if="metadata" :class="uiFinanceHint">月份沿用服务端时间边界（{{ metadata.month_timezone }}，UTC{{ metadata.month_utc_offset_seconds >= 0 ? '+' : '' }}{{ metadata.month_utc_offset_seconds / 3600 }}）。</p>
      </details>
    </div>
    <div ref="contentRegion" role="region" aria-label="预算内容" tabindex="-1" class="space-y-5">
      <!-- Total Budget Card -->
      <div :class="uiFinanceCard">
        <div class="budget-card-heading mb-5">
          <div :class="uiRowGap3" class="budget-heading-label">
            <div class="budget-icon-tile w-11 h-11">
              <Target :size="20" />
            </div>
            <div class="budget-label">
              <div :class="uiStrongText">月度总预算</div>
              <div :class="uiFinanceHint">{{ totalBudget ? basisLabel(totalBudget) : '控制每月总支出' }}</div>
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
          <div class="budget-total-metrics mb-4">
            <div class="budget-total-allowance">
              <div class="finance-muted mb-1">预算金额</div>
              <div class="budget-total-amount text-3xl font-bold text-(--ledger-text) font-nums">
                <span v-if="budgetAllowanceKnown(totalBudget)" class="text-base font-normal text-(--ledger-text-secondary) mr-0.5">¥</span>{{ budgetAllowanceKnown(totalBudget) ? formatMoney(totalBudget.amount) : totalBudget.scope_basis === 'inactive' ? '已停用' : '额度未记录' }}
              </div>
            </div>
            <div class="budget-total-usage text-right">
              <div class="finance-muted mb-1">已使用</div>
              <div class="text-xl font-bold font-nums" :class="getPercentTextColor(totalBudget)">{{ hasBudgetProgress(totalBudget) ? `${totalBudget.percentage}%` : '—' }}</div>
            </div>
          </div>
          
          <div v-if="hasBudgetProgress(totalBudget)" role="progressbar" aria-label="月度总预算使用率" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="progressValue(totalBudget.percentage)" :aria-valuetext="`已使用 ${totalBudget.percentage}%`" class="h-1.5 bg-(--ledger-line-subtle) rounded-full overflow-hidden mb-3">
            <div 
              :class="[uiProgressFill, getPercentColor(totalBudget.percentage)]"
              :style="{ width: `${progressValue(totalBudget.percentage)}%` }"
            ></div>
          </div>

          <div :class="uiFinanceMetric" class="budget-metric">
            <ContinuityLink :continuity-name="continuityName('drilldown', 'all')" class="budget-spent-link" aria-label="查看总预算已用明细" :to="transactionDrilldown({ source: 'budgets', month })">已用 ¥{{ formatMoney(totalBudget.spent || 0) }} <span aria-hidden="true">›</span></ContinuityLink>
            <span>{{ budgetAllowanceKnown(totalBudget) && totalBudget.remaining != null ? `剩余 ¥${formatMoney(totalBudget.remaining)}` : '剩余额度 —' }}</span>
          </div>

          <div v-if="hasBudgetProgress(totalBudget) && totalBudget.percentage >= totalBudget.alert_threshold" role="status" class="finance-notice mt-4 flex items-center gap-2 px-3 py-2 text-xs" :class="totalBudget.percentage >= 100 ? 'is-error' : 'is-warning'">
            <AlertCircle :size="14" class="shrink-0" aria-hidden="true" />
            <span>{{ totalBudget.percentage >= 100 ? '已超出预算' : '接近预算上限' }}</span>
          </div>
        </div>

        <div v-else class="text-center py-4 text-(--ledger-text-secondary)">
          <p class="text-sm mb-3">暂未设置月度总预算</p>
          <button 
            type="button"
            :class="uiFinanceSubtleButton"
            @click="openEditor('total', totalBudget, $event)"
          >
            立即设置
          </button>
        </div>
      </div>

      <!-- Member Budgets -->
      <div>
        <div class="budget-section-head is-member">
          <div>
            <h2 class="budget-section-title">家庭成员预算</h2>
            <p v-if="memberBudgets.length" :class="uiFinanceHint">按成员控制家庭支出额度，可选绑定到具体分类</p>
          </div>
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
        <div v-else-if="memberBudgets.length === 0" class="finance-card budget-member-empty">
          <Users :size="22" aria-hidden="true" />
          <div>
            <h3>{{ enabledFamilyMembers.length ? '还没有成员预算' : familyMembers.length ? '暂无启用成员' : '暂无家庭成员' }}</h3>
            <p v-if="!enabledFamilyMembers.length">{{ familyMembers.length ? '启用成员后，即可设置成员预算。' : '添加家庭成员后，即可为每位成员设置预算。' }}</p>
          </div>
          <button v-if="enabledFamilyMembers.length" type="button" :class="uiFinancePrimaryButton" @click="openEditor('member', null, $event)">添加成员预算</button>
          <RouterLink v-else to="/family" :class="uiFinanceSubtleButton">{{ familyMembers.length ? '管理家庭成员' : '创建家庭成员' }}</RouterLink>
        </div>
        <div v-else class="budget-member-list">
          <div
            v-for="budget in memberBudgets"
            :key="budget.id"
            class="finance-card budget-row group"
          >
            <div :class="uiAlignedCardHeading" class="budget-card-heading">
              <div class="budget-heading-label budget-label">
                <div class="budget-row-title">{{ budget.member_name || '家庭成员' }}</div>
                <div :class="uiFinanceMuted">{{ budget.category_name || '总预算' }} · {{ budgetAllowanceKnown(budget) ? `预算 ¥${formatMoney(budget.amount)}` : budget.scope_basis === 'inactive' ? '已停用' : '额度未记录' }}</div>
                <div :class="uiFinanceHint">{{ basisLabel(budget) }}</div>
              </div>
              <div class="budget-row-actions">
                <button
                  type="button"
                  :aria-label="`编辑${budget.member_name || '家庭成员'}的${budget.category_name || '总预算'}`"
                  :class="uiFinanceIconButton"
                  @click="openEditor('member', budget, $event)"
                >
                  <Edit2 :size="14" />
                </button>
                <button
                  type="button"
                  v-if="budget.scope_basis !== 'inactive'"
                  :aria-label="`停用${budget.member_name || '家庭成员'}的${budget.category_name || '总预算'}`"
                  :class="uiFinanceIconButton"
                  class="is-danger"
                  @click="openEditor('member', budget, $event, 'stop')"
                >
                  <Trash2 :size="14" />
                </button>
              </div>
            </div>
            <div class="space-y-2">
              <div :class="uiFinanceMetric" class="budget-metric">
                <ContinuityLink :continuity-name="continuityName('drilldown', [budget.member_id, budget.category_id].filter(Boolean).join('-') || 'all')" class="budget-spent-link" :aria-label="`查看${budget.member_name || ''}${budget.category_name || '总预算'}已用明细`" :to="transactionDrilldown({ source: 'budgets', month, categoryId: budget.category_id, memberId: budget.member_id })">已用 ¥{{ formatMoney(budget.spent || 0) }} <span aria-hidden="true">›</span></ContinuityLink>
                <span class="font-bold" :class="getPercentTextColor(budget)">
                  {{ hasBudgetProgress(budget) ? `${budget.percentage}%` : '—' }}
                </span>
              </div>
              <div v-if="hasBudgetProgress(budget)" :class="uiMiniProgress" role="progressbar" :aria-label="`${budget.member_name || '家庭成员'}的${budget.category_name ? `${budget.category_name}预算` : '总预算'}使用率`" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="progressValue(budget.percentage)" :aria-valuetext="`已使用 ${budget.percentage}%`">
                <div
                  :class="[uiProgressFill, getPercentColor(budget.percentage)]"
                  :style="{ width: `${progressValue(budget.percentage)}%` }"
                ></div>
              </div>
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
          <button
            type="button"
            v-if="availableCategories.length > 0"
            :class="uiFinancePrimaryButton"
            @click="openEditor('category', null, $event)"
          >
            添加分类预算
          </button>
        </div>

        <div v-else class="budget-member-list">
          <div 
            v-for="budget in categoryBudgets" 
            :key="budget.id"
            class="finance-card budget-row group"
          >
            <div :class="uiAlignedCardHeading" class="budget-card-heading">
              <div :class="uiRowGap3" class="budget-heading-label">
                <div 
                  class="budget-icon-tile w-10 h-10 text-xl"
                >
                  <DynamicIcon :icon="getCategoryIcon(budget.category_id)" :size="20" />
                </div>
                <div class="budget-label">
                  <div class="budget-row-title">{{ budget.category_name }}</div>
                  <div :class="uiFinanceMuted">{{ budgetAllowanceKnown(budget) ? `预算 ¥${formatMoney(budget.amount)}` : budget.scope_basis === 'inactive' ? '已停用' : '额度未记录' }}</div>
                  <div :class="uiFinanceHint">{{ basisLabel(budget) }}</div>
                </div>
              </div>
              <div class="budget-row-actions">
                <button 
                  type="button"
                  :aria-label="`编辑${budget.category_name}预算`"
                  :class="uiFinanceIconButton"
                  @click="openEditor('category', budget, $event)"
                >
                  <Edit2 :size="14" />
                </button>
                <button 
                  type="button"
                  v-if="budget.scope_basis !== 'inactive'"
                  :aria-label="`停用${budget.category_name}预算`"
                  :class="uiFinanceIconButton"
                  class="is-danger"
                  @click="openEditor('category', budget, $event, 'stop')"
                >
                  <Trash2 :size="14" />
                </button>
              </div>
            </div>

            <div class="space-y-2">
              <div :class="uiFinanceMetric" class="budget-metric">
                <ContinuityLink :continuity-name="continuityName('drilldown', [budget.member_id, budget.category_id].filter(Boolean).join('-') || 'all')" class="budget-spent-link" :aria-label="`查看${budget.member_name || ''}${budget.category_name || '总预算'}已用明细`" :to="transactionDrilldown({ source: 'budgets', month, categoryId: budget.category_id, memberId: budget.member_id })">已用 ¥{{ formatMoney(budget.spent || 0) }} <span aria-hidden="true">›</span></ContinuityLink>
                <span 
                  class="font-bold"
                  :class="getPercentTextColor(budget)"
                >
                  {{ hasBudgetProgress(budget) ? `${budget.percentage}%` : '—' }}
                </span>
              </div>
              <div v-if="hasBudgetProgress(budget)" :class="uiMiniProgress" role="progressbar" :aria-label="`${budget.category_name || '分类'}预算使用率`" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="progressValue(budget.percentage)" :aria-valuetext="`已使用 ${budget.percentage}%`">
                <div 
                  :class="[uiProgressFill, getPercentColor(budget.percentage)]"
                  :style="{ width: `${progressValue(budget.percentage)}%` }"
                ></div>
              </div>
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
.budget-icon-tile { display: flex; flex: none; align-items: center; justify-content: center; border-radius: var(--ledger-control-radius); background: var(--ledger-surface-subtle); color: var(--ledger-text-secondary); }
.budget-total-metrics { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 12px 20px; }
.budget-total-allowance { flex: 1 1 200px; min-width: 0; }
.budget-total-amount { overflow-wrap: anywhere; }
.budget-total-usage { min-width: 0; max-width: 100%; margin-left: auto; overflow-wrap: anywhere; }
.budget-metric { flex-wrap: wrap; align-items: center; gap: 4px 12px; overflow-wrap: anywhere; }
.budget-metric > * { min-width: 0; max-width: 100%; }
.budget-member-empty { display: flex; align-items: center; gap: 14px; padding: 18px; }
.budget-member-empty > svg { flex: none; }
.budget-member-empty:not(.finance-notice) > svg { color: var(--ledger-text-secondary); }
.budget-member-empty > div { flex: 1; min-width: 0; }
.budget-member-empty h3 { font-size: 14px; font-weight: 600; }
.budget-member-empty p { margin-top: 5px; font-size: 13px; line-height: 1.65; }
.budget-member-empty:not(.finance-notice) p { color: var(--ledger-text-secondary); }
.budget-member-empty a { text-decoration: none; }
.budget-section-title { font-size: 15px; line-height: 1.45; font-weight: 600; letter-spacing: -.012em; }
.budget-row { padding: 16px; }
.budget-section-head { display: flex; align-items: center; justify-content: space-between; gap: 14px; margin-bottom: 12px; }
.budget-section-head.is-member { flex-wrap: wrap; align-items: flex-start; }
.budget-member-list { display: flex; flex-direction: column; gap: 10px; }
.budget-row-actions { display: flex; flex: none; flex-wrap: wrap; max-width: 100%; margin-left: auto; gap: 4px; }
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
