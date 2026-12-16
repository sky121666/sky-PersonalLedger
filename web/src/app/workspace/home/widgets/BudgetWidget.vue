<script setup lang="ts">
import {
  uiWidgetMuted
} from '@/design-system/uiClasses'
import { computed } from 'vue'
import { Target } from '@lucide/vue'
import WidgetFrame from '../WidgetFrame.vue'
import { formatMoney, type ResourceState, type BudgetModel } from '../readModels'
const props = defineProps<{ state: ResourceState<BudgetModel>; size: 'small'|'medium'|'large' }>()
const emit = defineEmits<{ (e: 'navigate'): void }>()
const data = computed(() => props.state.data)
const remaining = computed(() => data.value?.remaining ?? 0)
const alertText = { over: '超支', exhausted: '刚好用完', near: '接近上限' }
const hasAllowance = computed(() => props.state.data?.allowanceState === 'known')
</script>
<template>
  <WidgetFrame title="本月预算" :size="size" tone="blue" class="home-widget-budget" :class="{ 'home-widget-empty': !hasAllowance }" interactive @activate="emit('navigate')">
    <template #icon><Target :size="18" aria-hidden="true" /></template>
    <template v-if="data && hasAllowance && data.visible && data.daysRemaining > 0" #badge>
      <span class="widget-badge">还剩 {{ data.daysRemaining }} 天</span>
    </template>
    <p v-if="hasAllowance && state.data?.isTrial" :class="uiWidgetMuted">试算 · 按当前设置</p>
    <p v-if="state.phase === 'error'" class="widget-error">{{ state.error }}<template v-if="data?.visible && hasAllowance"> · 上次已用 {{ data.percentage }}%</template></p>
    <template v-else-if="state.data">
      <p v-if="!hasAllowance" :class="uiWidgetMuted">{{ state.data.allowanceState === 'unknown' ? '本月额度未记录' : state.data.allowanceState === 'inactive' ? '本月总预算已停止' : '尚未设置总预算' }}</p>
      <div v-if="hasAllowance && data" class="budget-head">
        <p class="widget-hero" :class="{ 'amount-expense': data.visible && remaining < 0 }">
          <template v-if="!data.visible">****</template>
          <template v-else-if="!remaining">刚好用完</template>
          <template v-else><span>{{ remaining < 0 ? '超支' : '剩余' }}</span> {{ data.displayRemaining }}</template>
        </p>
        <p v-if="data.visible && remaining > 0 && data.dailyAvailable != null && data.daysRemaining > 0" class="daily">
          每天可用<strong>{{ formatMoney(data.dailyAvailable) }}</strong>
        </p>
      </div>
      <div v-if="hasAllowance && data?.visible" class="widget-progress budget-progress" role="progressbar" aria-label="本月预算使用率" :aria-valuenow="data.visualPercentage" :aria-valuetext="`${data.percentage}%`" aria-valuemin="0" aria-valuemax="100">
        <span :style="{ width: data.visualPercentage + '%' }" :class="{ 'is-near': remaining > 0 && data.alertThreshold != null && data.alertThreshold > 0 && (data.percentage ?? 0) >= data.alertThreshold, 'is-over': remaining < 0 }" />
        <i v-if="data.monthProgress != null" :style="{ left: data.monthProgress + '%' }" />
      </div>
      <div v-if="data?.visible" class="widget-split">
        <span>已用 {{ data.displaySpent }}<template v-if="hasAllowance"> · <span>{{ data.percentage }}%</span></template></span>
        <span v-if="hasAllowance && data.monthProgress != null" class="month-marker">月进度 {{ data.monthProgress }}%</span>
      </div>
      <p v-if="data?.visible && data.alertName" class="widget-warning">{{ data.alertName }}{{ data.alertStatus ? alertText[data.alertStatus] : '预算提醒' }}<template v-if="data.displayOver"> ¥{{ data.displayOver }}</template></p>
      <template v-if="size === 'large'">
        <p v-if="state.data.detailsPhase === 'error'" class="widget-error">分类预算加载失败，请刷新重试</p>
        <div v-else-if="state.data.categories.length" class="account-list">
          <div v-for="category in state.data.categories" :key="category.id" class="widget-split">
            <span>{{ category.name }}</span><span>{{ category.displaySpent }} / {{ category.displayAmount }}</span>
          </div>
        </div>
        <p v-else :class="uiWidgetMuted">{{ state.data.detailsPhase === 'ready' ? '暂无分类预算' : '正在加载分类预算' }}</p>
      </template>
    </template>
    <p v-else :class="uiWidgetMuted">正在加载预算</p>
  </WidgetFrame>
</template>
<style scoped>
.budget-head { display:flex; flex-wrap:wrap; gap:6px; align-items:center; justify-content:space-between; }
.widget-hero span,.daily { color:var(--card-muted); font-weight:500; font-size:13px; letter-spacing:0; }
.daily { text-align:end; font-size:12px; }
.daily strong { display:block; font-size:17px; color:var(--card-accent); font-variant-numeric:tabular-nums; }
.budget-progress { position:relative; overflow:visible; margin:5px 0; background:var(--ledger-surface); }
.budget-progress i,.month-marker:before { width:2px; background:var(--card-ink); border-radius:2px; }
.budget-progress i { position:absolute; top:-4px; height:16px; box-shadow:0 0 0 1px var(--card-surface); transform:translateX(-50%); }
.month-marker:before { content:''; display:inline-block; margin-right:5px; height:10px; }
</style>
