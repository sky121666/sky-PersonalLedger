<script setup lang="ts">
import {
  uiWidgetMuted
} from '@/design-system/uiClasses'
import WidgetFrame from '../WidgetFrame.vue'
import { computed } from 'vue'
import { Landmark } from '@lucide/vue'
import DynamicIcon from '@/design-system/icons/DynamicIcon.vue'
import type { AccountSummaryModel, ResourceState } from '../readModels'
const props = defineProps<{ state: ResourceState<AccountSummaryModel[]>; size: 'small'|'medium'|'large' }>()
const accounts = computed(() => props.state.data?.filter(item => !item.archived).slice(0, 6) ?? [])
const emit = defineEmits<{ (e: 'navigate'): void }>()
function scrollAccounts(event: KeyboardEvent) {
  if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return
  const strip = event.currentTarget as HTMLElement
  const targets: Record<string, number> = {
    ArrowLeft: strip.scrollLeft - 140, ArrowRight: strip.scrollLeft + 140,
    Home: 0, End: strip.scrollWidth - strip.clientWidth,
  }
  const left = targets[event.key]
  if (left === undefined) return
  event.preventDefault()
  strip.scrollTo({ left, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
}
</script>
<template>
  <WidgetFrame title="我的账户" :size="size" class="home-widget-accounts" interactive @activate="emit('navigate')">
    <template #icon><Landmark :size="18" aria-hidden="true" /></template>
    <p v-if="state.phase === 'error'" class="widget-error">{{ state.error }}</p>
    <div v-else-if="accounts.length" class="account-tiles" :class="{ 'account-rows': accounts.length <= 2 }" tabindex="0" role="region" aria-label="账户概览" @keydown="scrollAccounts">
      <div v-for="account in accounts" :key="account.id" class="account-tile">
        <span class="account-type account-type-with-icon"><DynamicIcon :icon="account.icon || 'wallet'" :size="17" aria-hidden="true" /><template v-if="accounts.length > 2">{{ account.typeName }}</template></span>
        <span class="account-name" :title="account.name">{{ account.name }}</span>
        <span class="account-balance-label"><template v-if="accounts.length <= 2"><span>{{ account.typeName }}</span> · </template>{{ account.balanceLabel }}</span>
        <strong :class="`amount-${account.balanceTone}`">{{ account.displayBalance }}</strong>
      </div>
    </div>
    <p v-else :class="uiWidgetMuted">{{ state.phase === 'ready' ? '暂无账户' : '正在加载账户' }}</p>
  </WidgetFrame>
</template>
<style scoped>
.account-type-with-icon { display:inline-flex; align-items:center; gap:5px; }
.account-balance-label { color:var(--card-muted); font-size:11px; line-height:1.4; }
.account-rows { grid-auto-flow:row; grid-auto-columns:minmax(0,1fr); gap:0; padding:0; }
.account-rows .account-tile {
  display:grid; grid-template-columns:36px minmax(25%,1fr) minmax(0,max-content);
  column-gap:10px; row-gap:2px; align-items:center; padding:10px 0; border:0; border-radius:0;
}
.account-rows .account-tile + .account-tile { border-top:1px solid var(--ledger-divider); }
.account-rows .account-type { grid-area:1/1/3/2; justify-content:center; margin:0; padding:0; height:36px; width:36px; border-radius:11px; background:var(--ledger-surface-subtle); }
.account-rows .account-name { grid-area:1/2/2/3; font-size:14px; font-weight:600; line-height:1.4; }
.account-rows .account-balance-label { grid-area:2/2/3/3; font-size:12px; }
.account-rows strong { grid-area:1/3/3/4; text-align:end; font-size:16px; }
@container ledger-card (max-width: 340px) {
  .account-rows .account-tile { grid-template-columns:32px minmax(0,1fr) minmax(0,54%); gap:4px 8px; }
  .account-rows .account-type { height:32px; width:32px; }
  .account-rows strong { font-size:14px; }
}
</style>
