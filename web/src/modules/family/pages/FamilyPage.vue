<script setup lang="ts">
import {
  uiFinanceButton,
  uiFinanceIconButton,
  uiWarningCard,
  uiFinanceMuted,
  uiFinanceCardHeading,
  uiFinanceSubtleButton,
  uiFinanceCard,
  uiFinanceField,
  uiFinanceInput,
  uiFinancePrimaryButton,
  uiFinanceDangerButton
} from '@/design-system/uiClasses'
import { computed, nextTick, ref, watch } from 'vue'
import { CheckCircle2, ChevronDown, Pencil, Plus, RefreshCw, ShieldCheck, Trash2, TrendingUp, Users } from '@lucide/vue'
import FinancePage from '@/design-system/components/FinancePage.vue'
import ContinuityLink from '@/platform/router/ContinuityLink.vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import ColorPicker from '@/design-system/components/ColorPicker.vue'
import { retryWithFocus } from '@/design-system/retryFocus'
import { familyToneStyle } from '../presentation'
import { activeBudgetMonitors, budgetAllowanceKnown, memberBudgetCoverage, useBudgetList } from '@/modules/budgets'
import { useFamilyData, useFamilyEditor, type FamilyMember, type FamilyStatisticsCategory, type FamilyStatisticsMember } from '@/modules/family'
import { useRoute } from 'vue-router'
import { restoreAnalysisMonth, useAnalysisMonth } from '@/composables/useAnalysisMonth'
import { transactionDrilldown } from '@/modules/transactions'
import { continuityName } from '@/design-system/continuity'

const disableTrigger = ref<HTMLElement | null>(null)
function confirmDisableMember(member: FamilyMember, event: MouseEvent) {
  disableTrigger.value = event.currentTarget as HTMLElement
  memberToDisable.value = member
}
const memberTrigger = ref<HTMLElement | null>(null)
const memberReturnFocus = ref<HTMLElement | null>(null)
const memberPanel = ref<HTMLElement | null>(null)
const saveErrorElement = ref<HTMLElement | null>(null)
const disableErrorElement = ref<HTMLElement | null>(null)
const route = useRoute()
const expandedMember = ref<string | null>(typeof route.query.member === 'string' ? route.query.member : null)
const memberColors = ['#007aff','#159b67','#db7d2c','#d95e8c','#6d66db']
const month = useAnalysisMonth()
const { members, summary, statistics, membersLoadFailed, membersLoading, loading: familyLoading, loadError: familyLoadError, loadData: loadFamily } = useFamilyData(month)
const budgets = useBudgetList(month)
const memberBudgets = computed(() => budgets.data.value?.member_budgets ?? [])
const loading = computed(() => familyLoading.value || budgets.isPending.value || budgets.isFetching.value)
const loadError = computed(() => familyLoadError.value || (budgets.isError.value ? budgets.error.value?.message || '成员预算加载失败' : ''))
const retrying = ref(false)
const retryError = ref('')
const displayedLoadError = computed(() => loadError.value || (retrying.value ? retryError.value : ''))
const {
  form, editingId, showMemberModal, memberEditor, memberToDisable, saving, disablingMember,
  nameError, saveError, disableError,
  openMemberManager: startMemberManager, addMember: startAddingMember, editMember: startEditingMember,
  saveMember: submitMember, disableMember: submitDisable,
} = useFamilyEditor(members)
const memberDataUnavailable = computed(() => membersLoading.value || membersLoadFailed.value)
const editorColors = computed(() => [...new Set([...memberColors, form.color].filter(color => /^#[\da-f]{6}$/i.test(color)))])

const enabledMembers = computed(() => members.value.filter(member => member.is_enabled))
const rankedMembers = computed(() => [...(statistics.value?.members || [])].sort((a, b) => b.expense_total - a.expense_total))
const attribution = computed(() => {
  if (!summary.value || !Array.isArray(summary.value.members)) return null
  const assigned = summary.value.members.reduce((sum, member) => sum + Math.round(member.expense_total * 100), 0)
  return { assigned: assigned / 100, unassigned: (Math.round(summary.value.total_expense * 100) - assigned) / 100 }
})
const displayMembers = computed<FamilyStatisticsMember[]>(() => {
  if (!statistics.value) return []
  const rows = [...rankedMembers.value]
  for (const member of members.value) if (!rows.some(row => row.member_id === member.id)) {
    rows.push({ member_id: member.id, name: member.name, relationship: member.relationship, color: member.color, expense_total: 0, count: 0, categories: [] })
  }
  return rows
})
function focusMemberName() {
  void nextTick(() => document.querySelector<HTMLInputElement>('#family-member-form input[aria-label="成员名称"]')?.focus({ preventScroll: true }))
}
function rememberMemberTrigger(event?: Event) {
  if (!showMemberModal.value) memberReturnFocus.value = event?.currentTarget instanceof HTMLElement ? event.currentTarget : memberTrigger.value
}
function openMemberManager(event?: Event) { rememberMemberTrigger(event); startMemberManager() }
function addMember(event?: Event) { rememberMemberTrigger(event); startAddingMember(); focusMemberName() }
function editMember(member: FamilyMember, event?: Event) { rememberMemberTrigger(event); startEditingMember(member); focusMemberName() }
async function saveMember() {
  if (saving.value) return
  await submitMember()
  await nextTick()
  if (nameError.value) focusMemberName()
  else if (saveError.value) saveErrorElement.value?.focus()
}
async function disableMember() {
  if (disablingMember.value) return
  await submitDisable()
  await nextTick()
  if (disableError.value) disableErrorElement.value?.focus()
}
function memberState(id: string) { return members.value.find(member => member.id === id) }
function memberDescription(id: string) {
  const member = memberState(id)
  return member ? !member.is_enabled ? '已停用' : member.is_default ? '默认成员' : member.relationship : '历史归属'
}
const memberBudgetStats = computed(() => memberBudgetCoverage(memberBudgets.value))
const topMemberBudgets = computed(() => activeBudgetMonitors(memberBudgets.value).sort((a, b) => Number(b.percentage || 0) - Number(a.percentage || 0)).slice(0, 4))

watch(month, () => { expandedMember.value = null })

async function loadData() {
  await Promise.all([loadFamily(), budgets.refetch()])
}
async function retryData(event: Event) {
  if (loading.value || retrying.value) return
  retryError.value = loadError.value
  retrying.value = true
  return retryWithFocus(event, async () => {
    try { await loadData() } finally { retrying.value = false }
  }, () => memberPanel.value)
}

function formatMoney(value = 0) {
  return `¥${Number(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function budgetStatusClass(percentage = 0) {
  if (percentage >= 100) return 'text-(--ledger-error-text)'
  if (percentage >= 80) return 'text-(--ledger-warning-text)'
  return 'text-(--ledger-success-text)'
}

function memberShare(member: FamilyStatisticsMember) {
  const total = Number(statistics.value?.total_expense || 0)
  if (total <= 0) return 0
  return Math.round((Number(member.expense_total || 0) / total) * 100)
}

function categoryShare(member: FamilyStatisticsMember, category: FamilyStatisticsCategory) {
  const total = Number(member.expense_total || 0)
  if (total <= 0) return 0
  return Math.max(0, Math.min(100, (Number(category.amount || 0) / total) * 100))
}
</script>

<template>
  <FinancePage title="家庭" :continuity-name="continuityName('page', 'family')">
    <template #actions><button ref="memberTrigger" :class="uiFinanceButton" aria-label="管理成员" :disabled="memberDataUnavailable" @click="openMemberManager"><Users :size="17" /><span>管理成员</span></button><button :class="uiFinanceIconButton" aria-label="刷新家庭数据" :disabled="loading" :aria-busy="loading" @click="loadData"><RefreshCw :size="17" /></button></template>
    <div v-if="displayedLoadError" role="alert" :class="uiWarningCard"><p>{{ month }} 部分家庭数据加载失败：{{ displayedLoadError }}</p><p v-if="summary" class="mt-1">以下为各项最近成功结果，失败部分尚未更新。</p><button class="finance-button is-subtle mt-3" :disabled="loading || retrying" :aria-busy="loading || retrying" @click="retryData">{{ loading || retrying ? '重新加载中…' : '重新加载' }}</button></div>
    <p v-else-if="loading" role="status" :class="uiFinanceMuted">正在加载 {{ month }} 家庭数据…</p>
    <section class="family-overview">
      <div class="finance-card family-count"><p :class="uiFinanceMuted">启用成员</p><strong>{{ !memberDataUnavailable ? enabledMembers.length : '—' }}<span>位</span></strong></div>
      <div class="finance-card family-total"><div class="family-total-top"><div><p :class="uiFinanceMuted">所选月份家庭支出</p><strong class="font-nums">{{ summary ? formatMoney(summary.total_expense) : '—' }}</strong></div><input v-model="month" @change="restoreAnalysisMonth($event, month)" @blur="restoreAnalysisMonth($event, month)" aria-label="家庭统计月份" type="month" class="finance-input family-month" /></div><div v-if="attribution" class="family-attribution"><span>已归属 <strong class="font-nums">{{ formatMoney(attribution.assigned) }}</strong></span><RouterLink class="family-detail-link" aria-label="查看未归属支出明细" :to="transactionDrilldown({ source: 'family', month, memberId: null })">未归属 <strong class="font-nums">{{ formatMoney(attribution.unassigned) }}</strong><span aria-hidden="true"> ›</span></RouterLink></div></div>
    </section>
    <section ref="memberPanel" class="finance-card family-member-panel" aria-label="成员支出" tabindex="-1" :aria-busy="loading">
      <div :class="uiFinanceCardHeading"><h2>成员支出 <span :class="uiFinanceMuted">{{ membersLoadFailed ? '成员资料读取失败' : membersLoading ? '成员资料加载中…' : `${enabledMembers.length} 位启用成员` }}</span></h2><span :class="uiFinanceMuted">{{ statistics?.month || month }}</span></div>
      <div v-if="statistics">
        <article v-for="member in displayMembers" :key="member.member_id" class="family-member-row family-tone" :style="familyToneStyle('member', member.member_id, member.color)">
          <button class="family-member-button" :aria-expanded="expandedMember === member.member_id" @click="expandedMember = expandedMember === member.member_id ? null : member.member_id">
            <span class="family-avatar">{{ (member.name || '历史成员').slice(0,1) }}</span><span class="family-member-name"><strong>{{ member.name || '历史成员' }}</strong><small>{{ memberDescription(member.member_id) || member.relationship || '成员' }}</small></span><span class="family-member-track"><i :style="{ width: `${Math.max(0, Math.min(memberShare(member),100))}%` }"></i></span><strong class="family-member-amount font-nums">{{ formatMoney(member.expense_total) }}</strong><span class="family-member-share">{{ memberShare(member) }}%</span><ChevronDown :size="16" class="family-chevron" :class="{ 'is-open': expandedMember === member.member_id }" />
          </button>
          <div v-if="expandedMember === member.member_id" class="family-member-details"><ContinuityLink v-for="category in member.categories" :key="category.category_id || category.name" :continuity-name="continuityName('drilldown', `${member.member_id}-${category.category_id || 'uncategorized'}`)" class="family-category-row family-tone" :style="familyToneStyle('category', category.category_id || category.name, category.color || member.color)" :aria-label="`查看${member.name || '历史成员'}${category.name || '未分类'}明细`" :to="transactionDrilldown({ source: 'family', month, memberId: member.member_id, categoryId: category.category_id })"><span>{{ category.name || '未分类' }}</span><strong class="font-nums">{{ formatMoney(category.amount) }}</strong><i :style="{ width: `${categoryShare(member,category)}%` }"></i></ContinuityLink><ContinuityLink :continuity-name="continuityName('drilldown', member.member_id)" class="finance-button is-subtle" :aria-label="`查看${member.name || '历史成员'}全部支出明细`" :to="transactionDrilldown({ source: 'family', month, memberId: member.member_id })">全部支出明细 <span aria-hidden="true">›</span></ContinuityLink><p v-if="!member.categories.length" :class="uiFinanceMuted">本月暂无分类支出</p><button v-if="memberState(member.member_id)" :class="uiFinanceSubtleButton" :aria-label="`编辑成员 ${member.name}`" :disabled="memberDataUnavailable" @click="editMember(memberState(member.member_id)!, $event)"><Pencil :size="15" />编辑成员</button></div>
        </article>
        <article v-if="attribution && attribution.unassigned !== 0" class="family-member-row"><RouterLink class="family-member-button is-unassigned" aria-label="查看未归属全部支出明细" :to="transactionDrilldown({ source: 'family', month, memberId: null })"><span class="family-avatar is-unassigned"><Users :size="18" /></span><span class="family-member-name"><strong>未归属</strong><small>尚未指定成员</small></span><strong class="family-member-amount font-nums">{{ formatMoney(attribution.unassigned) }}</strong></RouterLink></article>
        <div v-if="!displayMembers.length && !memberDataUnavailable" class="finance-empty"><h2>暂无家庭成员</h2><p>成员用于标记支出归属，未归属的支出仍计入家庭总额。</p><button class="finance-button is-primary mt-4" @click="addMember($event)"><Plus :size="17" />新增成员</button></div>
        <div v-else-if="!displayMembers.length" class="finance-empty"><p>{{ membersLoading ? '正在加载成员资料…' : '成员资料读取失败，请重新加载。' }}</p></div>
      </div>
      <div v-else class="finance-empty"><p>{{ loading ? '正在加载所选月份支出结构…' : '尚未获取所选月份支出结构，请重新加载。' }}</p></div>
    </section>
    <p v-if="displayMembers.length" :class="uiFinanceMuted">成员用于支出归属。未归属的支出仍计入家庭总额。</p>
      <section
        v-if="topMemberBudgets.length"
        class="family-budget-panel"
        :class="uiFinanceCard"
      >
        <div class="flex flex-col gap-5 md:flex-row md:items-start">
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2 text-sm text-(--ledger-text-secondary)">
              <ShieldCheck :size="17" />
              <span>家庭预算健康度</span>
            </div>
            <div class="mt-3 flex flex-wrap items-end gap-x-4 gap-y-2">
              <p class="text-3xl font-semibold tabular-nums">{{ memberBudgetStats.percentage === null ? '额度未记录' : `${memberBudgetStats.percentage}%` }}</p>
              <p class="pb-1 text-sm text-(--ledger-text-secondary)">
                已用 {{ formatMoney(memberBudgetStats.spent) }}<template v-if="memberBudgetStats.amount !== null"> / {{ formatMoney(memberBudgetStats.amount) }}</template>
              </p>
            </div>
            <div v-if="memberBudgetStats.percentage !== null" class="mt-4 h-2.5 overflow-hidden rounded-full bg-(--ledger-line-subtle)">
              <div
                class="h-full rounded-full bg-(--ledger-action) "
                :style="{ width: `${Math.min(memberBudgetStats.percentage, 100)}%` }"
              />
            </div>
            <p v-if="memberBudgetStats.remaining !== null" class="mt-3 text-sm" :class="budgetStatusClass(memberBudgetStats.percentage || 0)">
              剩余额度 {{ formatMoney(memberBudgetStats.remaining) }}
            </p>
            <p v-else class="mt-3 text-sm text-(--ledger-text-secondary)">{{ memberBudgetStats.unknownCount }} 项额度未记录，不计算总使用率。</p>
            <p v-if="memberBudgetStats.trialCount" class="mt-2 text-xs text-(--ledger-text-secondary)">含 {{ memberBudgetStats.trialCount }} 项按当前设置试算；汇总不代表该月已记录额度。</p>
            <p class="mt-2 text-xs text-(--ledger-text-secondary)">成员设置总预算时按总预算计算；未设置时汇总其分类额度及对应支出。</p>
          </div>
          <div class="family-budget-list">
            <div
              v-for="budget in topMemberBudgets"
              :key="budget.id"
              class="family-budget-monitor min-w-0 rounded-2xl border border-(--ledger-line) bg-(--ledger-surface-subtle) p-4"
            >
              <div class="flex items-center justify-between gap-3">
                <div class="min-w-0">
                  <p class="family-wrap font-semibold">{{ budget.member_name || '家庭成员' }}</p>
                  <p class="family-wrap mt-1 text-xs text-(--ledger-text-secondary)">{{ budget.category_name || '总预算' }}</p>
                </div>
                <div class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-(--ledger-surface-raised)">
                  <TrendingUp :size="16" :class="budgetStatusClass(budget.percentage || 0)" />
                </div>
              </div>
              <div class="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span class="text-(--ledger-text-secondary)">已用 {{ formatMoney(budget.spent || 0) }}</span>
                <span class="font-semibold tabular-nums" :class="budgetStatusClass(budget.percentage || 0)">
                  {{ budgetAllowanceKnown(budget) ? `${Math.round(Number(budget.percentage || 0))}%` : '额度未记录' }}
                </span>
              </div>
              <p v-if="budget.scope_basis === 'current_settings_trial'" class="mt-2 text-xs text-(--ledger-text-secondary)">按当前设置试算 · 不是该月额度记录</p>
              <p v-else-if="budget.scope_basis === 'recorded'" class="mt-2 text-xs text-(--ledger-text-secondary)">按该月已记录额度计算</p>
            </div>
          </div>
        </div>
      </section>
    <AppDialog v-if="showMemberModal" :title="memberEditor ? editingId ? '编辑成员' : '新增成员' : '管理成员'" :busy="saving" :return-focus="memberReturnFocus" :fallback-focus="memberTrigger" :initial-focus="memberEditor ? '#family-member-name' : undefined" @close="showMemberModal = false">
      <form v-if="memberEditor" id="family-member-form" class="space-y-4" novalidate :aria-busy="saving" @submit.prevent="saveMember">
        <div class="finance-form-grid">
          <label :class="uiFinanceField">成员名称
            <input id="family-member-name" v-model="form.name" aria-label="成员名称" placeholder="成员名称" :class="uiFinanceInput" :disabled="saving" required :aria-invalid="Boolean(nameError)" :aria-describedby="nameError ? 'family-name-error' : undefined" />
            <span v-if="nameError" id="family-name-error" role="alert" class="finance-form-error">{{ nameError }}</span>
          </label>
          <label :class="uiFinanceField">关系（可选）<input v-model="form.relationship" aria-label="关系" placeholder="关系，例如 家人 / 子女" :class="uiFinanceInput" :disabled="saving" /></label>
        </div>
        <fieldset class="family-colors" :disabled="saving">
          <ColorPicker v-model="form.color" :colors="editorColors" label="头像颜色" />
          <label class="family-custom-color"><span>自定义头像颜色</span><input v-model="form.color" type="color" aria-label="自定义头像颜色" :disabled="saving" /></label>
          <p class="finance-muted">保留所选颜色，页面会按当前主题适配显示。</p>
        </fieldset>
        <template v-if="editingId">
          <label class="family-switch-row"><span><strong>启用此成员</strong><small>停用后保留历史归属</small></span><input v-model="form.is_enabled" type="checkbox" role="switch" aria-label="启用此成员" class="family-switch" :disabled="saving" /></label>
          <label class="family-switch-row"><span><strong>设为默认成员</strong><small>在成员列表中优先显示</small></span><input v-model="form.is_default" type="checkbox" role="switch" aria-label="设为默认成员" class="family-switch" :disabled="saving || !form.is_enabled" /></label>
        </template>
        <p v-if="saveError" ref="saveErrorElement" role="alert" tabindex="-1" class="finance-form-error">{{ saveError }}</p>
      </form>
      <div v-else><button class="finance-button is-primary mb-4" @click="addMember"><Plus :size="17" />新增成员</button><div v-if="!members.length" class="finance-empty"><p>暂无家庭成员</p></div><div v-for="member in members" :key="member.id" class="family-management-row family-tone" :style="familyToneStyle('member', member.id, member.color)"><button class="family-management-edit" :aria-label="`编辑成员 ${member.name}`" @click="editMember(member, $event)"><span class="family-avatar">{{ member.name.slice(0,1) }}</span><span><strong>{{ member.name }}</strong><small>{{ member.relationship || '成员' }} · {{ member.is_enabled ? '启用' : '停用' }}</small></span><CheckCircle2 v-if="member.is_default" :size="16" class="shrink-0 text-(--ledger-success-text)" /></button><button v-if="member.is_enabled" class="finance-icon-button family-disable" :aria-label="`停用成员 ${member.name}`" @click="confirmDisableMember(member, $event)"><Trash2 :size="17" /></button></div></div>
      <template #footer><template v-if="memberEditor"><button :class="uiFinanceButton" :disabled="saving" @click="showMemberModal = false">取消</button><button :aria-busy="saving" :class="uiFinancePrimaryButton" type="submit" form="family-member-form" :disabled="saving">{{ saving ? '保存中…' : '保存' }}</button></template><button v-else :class="uiFinanceButton" @click="showMemberModal = false">关闭</button></template>
    </AppDialog>
    <AppDialog v-if="memberToDisable" title="停用成员" :busy="disablingMember" :return-focus="disableTrigger" sheet @close="memberToDisable = null">
      <p class="family-wrap" :class="uiFinanceMuted">停用成员「{{ memberToDisable.name }}」？历史交易归属仍会保留。</p>
      <p v-if="disableError" ref="disableErrorElement" role="alert" tabindex="-1" class="finance-form-error">{{ disableError }}</p>
      <template #footer><button :class="uiFinanceButton" :disabled="disablingMember" @click="memberToDisable = null">取消</button><button :aria-busy="disablingMember" :class="uiFinanceDangerButton" :disabled="disablingMember" @click="disableMember">{{ disablingMember ? '停用中…' : '确认停用' }}</button></template>
    </AppDialog>
  </FinancePage>
</template>

<style scoped>
.family-tone { --family-display: var(--family-raw, var(--ledger-text-secondary)); }
:root[data-ledger-theme]:not([data-ledger-theme="classic"]) .family-tone { --family-display: var(--family-series, var(--ledger-series-1)); }
.family-detail-link { color: var(--ledger-link); display: inline-flex; align-items: center; gap: 5px; min-height: 44px; border-radius: 8px; }
.family-category-row:focus-visible,.family-detail-link:focus-visible,.family-member-panel:focus-visible,.family-management-edit:focus-visible,.family-switch:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 2px; }
.family-member-button:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: -3px; }
.family-wrap,.family-budget-panel { overflow-wrap: anywhere; }
.family-budget-panel { min-width: 0; }
.family-budget-list { display: grid; min-width: 0; flex: 1.2; grid-template-columns: repeat(auto-fit,minmax(min(100%,220px),1fr)); gap: 12px; }
.family-disable { color: var(--ledger-error-text); }
.family-category-row:hover { background: var(--ledger-surface-subtle); }
.family-overview { display: grid; grid-template-columns: 160px minmax(0,1fr); gap: 16px; }
.family-count,.family-total { min-width: 0; padding: 22px; }
.family-total-top > div { min-width: 0; max-width: 100%; }
.family-count > strong { display: flex; align-items: baseline; gap: 8px; margin-top: 12px; font-size: 30px; font-weight: 550; }
.family-count > strong > span { font-size: 12px; color: var(--ledger-text-secondary); font-weight: 400; }
.family-total-top { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; }
.family-total-top strong { display: block; margin-top: 9px; font-size: 28px; font-weight: 600; overflow-wrap: anywhere; }
.family-month { width: 154px; min-height: 38px; font-size: 12px; }
.family-attribution { display: flex; flex-wrap: wrap; gap: 6px 24px; padding-top: 12px; margin-top: 16px; border-top: 1px solid var(--ledger-line); color: var(--ledger-text-secondary); font-size: 12px; }
.family-attribution strong { margin-left: 4px; color: var(--ledger-text); font-weight: 500; }
.family-attribution > * { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.family-detail-link { flex-wrap: wrap; }
.family-member-panel { overflow: hidden; }
.family-member-panel > .finance-card-heading { padding: 18px 20px 14px; margin-bottom: 0; }
.family-member-button { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 72px; padding: 14px 20px; text-align: left; border-top: 1px solid var(--ledger-line); }
.family-avatar { display: grid; place-items: center; flex: none; width: 38px; height: 38px; border-radius: 12px; background: color-mix(in srgb, var(--family-display) 16%, var(--ledger-surface)); color: var(--ledger-text); font-size: 13px; font-weight: 600; }
.family-avatar.is-unassigned { background: var(--ledger-surface-subtle); color: var(--ledger-text-secondary); }
.family-member-name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.family-member-name strong { display: block; font-size: 14px; font-weight: 550; }
.family-member-name small { display: block; color: var(--ledger-text-secondary); font-size: 12px; margin-top: 3px; }
.family-member-amount { flex: none; min-width: 0; max-width: 100%; font-size: 14px; font-weight: 550; overflow-wrap: anywhere; }
.family-member-share { width: 45px; text-align: right; color: var(--ledger-text-secondary); font-size: 12px; }
.family-member-track { width: 140px; height: 5px; overflow: hidden; background: var(--ledger-line); border-radius: 99px; }
.family-member-track i { display: block; height: 100%; border-radius: inherit; background: var(--family-display); }
.family-chevron { flex: none; color: var(--ledger-text-secondary); transition: transform var(--ledger-motion-selection) var(--ledger-ease-standard); }
.family-chevron.is-open { transform: rotate(180deg); }
.family-member-details { padding: 0 20px 18px 70px; }
.family-category-row { position: relative; display: flex; justify-content: space-between; gap: 12px; padding: 12px 0; border-bottom: 1px solid var(--ledger-line); font-size: 12px; }
.family-category-row span { min-width: 0; color: var(--ledger-text-secondary); overflow-wrap: anywhere; }
.family-category-row strong { flex-shrink: 0; min-width: 0; max-width: 100%; font-weight: 500; overflow-wrap: anywhere; }
.family-category-row > i { position: absolute; left: 0; bottom: 0; height: 2px; background: var(--family-display); }
.family-member-details .finance-button { margin-top: 12px; }
.family-colors { min-width: 0; padding: 0; border: 0; }
.family-colors:disabled { opacity: .65; }
.family-custom-color { display: flex; align-items: center; gap: 12px; margin: 12px 0 8px; font-size: 14px; }
.family-custom-color input { width: 44px; height: 44px; border: 1px solid var(--ledger-control-line); border-radius: var(--ledger-control-radius); background: var(--ledger-surface-field); }
.family-custom-color input:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 2px; }
.family-switch-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 0; border-top: 1px solid var(--ledger-line); }
.family-switch-row strong { font-size: 14px; font-weight: 500; }
.family-switch-row small { display: block; font-size: 12px; color: var(--ledger-text-secondary); margin-top: 4px; }
.family-switch { appearance: none; flex: none; width: 44px; height: 28px; border: 1px solid var(--ledger-control-line); position: relative; border-radius: 99px; background: var(--ledger-surface-subtle); cursor: pointer; transition: background-color var(--ledger-motion-selection) var(--ledger-ease-standard); }
.family-switch::before { content: ''; position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%; background: var(--ledger-text-secondary); transition: transform var(--ledger-motion-selection) var(--ledger-ease-standard); }
.family-switch:checked { background: var(--ledger-action); border-color: var(--ledger-action); }
.family-switch:disabled { opacity: .55; cursor: not-allowed; }
.family-switch:checked::before { background: var(--ledger-text-on-action); transform: translateX(16px); }
.family-management-row { display: flex; align-items: center; gap: 12px; border-top: 1px solid var(--ledger-line); padding: 12px 0; }
.family-management-edit { display: flex; flex: 1; min-width: 0; min-height: 44px; align-items: center; gap: 12px; text-align: left; border-radius: 8px; }
.family-management-edit > span:nth-child(2) { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.family-management-edit strong { font-size: 14px; font-weight: 500; }
.family-management-edit small { display: block; margin-top: 3px; color: var(--ledger-text-secondary); font-size: 12px; }
@media (hover:hover) and (pointer:fine) { .family-member-button:not(.is-unassigned):hover { background: var(--ledger-action-subtle); } }
@media (max-width:767px) {
  .family-overview { grid-template-columns: 94px minmax(0,1fr); gap: 10px; }
  .family-count,.family-total { padding: 17px 14px; }
  .family-total-top strong { font-size: 24px; }
  .family-count > strong { font-size: 28px; }
  .family-month { width: 100%; max-width: 220px; }
  .family-attribution { gap: 6px 12px; }
  .family-member-panel > .finance-card-heading { padding: 17px 16px 13px; }
  .family-member-button { display: grid; grid-template-columns: 38px minmax(0,1fr) 16px; padding: 13px 16px; gap: 8px 9px; }
  .family-member-button > .family-avatar { grid-column: 1; grid-row: 1; }
  .family-member-name { grid-column: 2; grid-row: 1; }
  .family-member-amount { grid-column: 2 / -1; grid-row: 2; }
  .family-chevron { grid-column: 3; grid-row: 1; }
  .family-category-row { flex-direction: column; gap: 6px; }
  .family-month { font-size: 16px; }
  .family-member-track,.family-member-share { display: none; }
  .family-member-name strong,.family-member-amount { font-size: 13px; }
  .family-member-details { padding: 0 16px 18px; }
}
@media (max-width:479px) {
  .family-overview { grid-template-columns: minmax(0,1fr); }
  .family-count { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .family-count > strong { margin-top: 0; font-size: 24px; }
  .family-total-top strong { font-size: 22px; }
  .family-member-panel > .finance-card-heading { flex-wrap: wrap; gap: 6px; }
}
@media (prefers-reduced-motion:reduce) {
  .family-chevron,.family-switch,.family-switch::before { transition: none; }
}
</style>
