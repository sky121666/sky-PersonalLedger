<script setup lang="ts">
import {
  uiFinanceIconButton
} from '@/design-system/uiClasses'
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CreditCard, Layers, Bell, RefreshCw } from '@lucide/vue'
import FinancePage from '@/design-system/components/FinancePage.vue'
import SelectionControl from '@/design-system/components/SelectionControl.vue'
import DebtView from './DebtPage.vue'
import ReminderView from './ReminderPage.vue'
import { continuityName } from '@/design-system/continuity'

const debtView = ref<InstanceType<typeof DebtView> | null>(null)
const sections = [{ value: 'plans', label: '账户与分期', icon: Layers }, { value: 'reminders', label: '还款提醒', icon: Bell }]
const route = useRoute()
const router = useRouter()
const section = computed(() => route.query.view === 'reminders' && typeof route.query.operation_id !== 'string' ? 'reminders' : 'plans')

function switchSection(value: 'plans' | 'reminders') {
  const query = { ...route.query }
  delete query.operation_id
  if (value === 'reminders') query.view = 'reminders'
  else delete query.view
  void router.replace({ path: '/reminders', query })
}
</script>

<template>
  <FinancePage title="负债管理" subtitle="账户、分期与还款提醒" :icon="CreditCard" :continuity-name="continuityName('page', 'reminders')">
    <template #actions><button v-if="section === 'plans'" :class="uiFinanceIconButton" aria-label="刷新分期数据" :disabled="debtView?.loading || debtView?.saving" @click="debtView?.refresh()"><RefreshCw :size="18" :class="{ 'animate-spin': debtView?.loading }" /></button></template>
    <SelectionControl :model-value="section" label="负债管理视图" :options="sections" solid @update:model-value="switchSection($event as 'plans' | 'reminders')" />
    <!-- Keep pending financial commands mounted while switching the visible section. -->
    <DebtView ref="debtView" v-show="section === 'plans'" embedded :active="section === 'plans'" />
    <ReminderView v-show="section === 'reminders'" embedded :active="section === 'reminders'" />
  </FinancePage>
</template>
