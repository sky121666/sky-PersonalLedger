<script setup lang="ts">
import {
  uiWidgetMuted
} from '@/design-system/uiClasses'
import { computed } from 'vue'
import { Target } from '@lucide/vue'
import WidgetFrame from '../WidgetFrame.vue'
import type { ResourceState, BudgetModel } from '../readModels'
const props = defineProps<{ state: ResourceState<BudgetModel>; size: 'small'|'medium'|'large' }>()
const emit = defineEmits<{ (e: 'navigate'): void }>()
const progress = computed(() => props.state.data ? `${props.state.data.visualPercentage}%` : '0%')
const hasAllowance = computed(() => props.state.data?.allowanceState === 'known')
</script>
<template>
  <WidgetFrame title="本月预算" :size="size" tone="blue" class="home-widget-budget" :class="{ 'home-widget-empty': !hasAllowance }" interactive @activate="emit('navigate')">
    <template #icon><Target :size="18" aria-hidden="true" /></template>
    <template #badge><span v-if="state.data && hasAllowance" class="widget-badge">{{ state.data.percentage }}%</span></template>
    <p v-if="hasAllowance && state.data?.isTrial" :class="uiWidgetMuted">试算 · 按当前设置</p>
    <p v-if="state.phase === 'error'" class="widget-error">{{ state.error }}</p>
    <template v-else-if="state.data">
      <p v-if="!hasAllowance" :class="uiWidgetMuted">{{ state.data.allowanceState === 'unknown' ? '本月额度未记录' : state.data.allowanceState === 'inactive' ? '本月总预算已停止' : '尚未设置总预算' }}</p>
      <div class="widget-split"><span>已用 {{ state.data.displaySpent }}</span><span v-if="hasAllowance">剩余 {{ state.data.displayRemaining }}</span></div>
      <div v-if="hasAllowance" class="widget-progress budget-progress" role="progressbar" aria-label="本月预算使用率" :aria-valuenow="state.data.visualPercentage" :aria-valuetext="`${state.data.percentage}%`" aria-valuemin="0" aria-valuemax="100">
        <span :style="{ width: progress }" :class="{ 'is-near': (state.data.percentage ?? 0) >= 80, 'is-over': (state.data.percentage ?? 0) >= 100 }"></span>
      </div>
      <p v-if="state.data.alertName" class="widget-warning">{{ state.data.alertName }}{{ state.data.alertOver ? '超支' : '接近上限' }}</p>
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
