<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, Search, X } from '@lucide/vue'
import DynamicIcon from '@/design-system/icons/DynamicIcon.vue'
import { continuityName, continuityStyle } from '@/design-system/continuity'
import { balancePresentation, money } from '../accountPresentation'
import type { Account } from '../api'
defineEmits<{ select: [account: Account] }>()
const props = defineProps<{ accounts: Account[]; selectedId?: string; searchable?: boolean; revealSelected?: boolean; transitionId?: string }>()
function revealChoice(event: FocusEvent) {
  if (!props.revealSelected || !choiceList.value || !(event.currentTarget instanceof HTMLElement)) return
  // Layout coordinates stay correct while AppDialog's ancestor is animating its scale.
  const row = event.currentTarget, list = choiceList.value
  const top = row.offsetTop - 6, bottom = row.offsetTop + row.offsetHeight + 6
  if (top < list.scrollTop) list.scrollTop = top
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
}
const search = ref('')
const searchInput = ref<HTMLInputElement | null>(null)
const choiceList = ref<HTMLElement | null>(null)
function clearSearch() { search.value = ''; searchInput.value?.focus() }
const filtered = computed(() => props.accounts.filter(a => a.name.toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase())))
</script>
<template>
  <nav class="account-choices" :class="{ 'is-searchable': searchable }" aria-label="选择账户">
    <div v-if="searchable || accounts.length > 7 || search.length > 0" class="account-search"><Search :size="16" aria-hidden="true" /><input ref="searchInput" v-model="search" type="search" aria-label="搜索账户" placeholder="搜索账户" autocomplete="off" /><button v-if="search" type="button" aria-label="清除搜索" @click="clearSearch"><X :size="16" aria-hidden="true" /></button></div>
    <p v-if="searchable" class="choice-count" aria-live="polite">{{ filtered.length }} 个账户</p>
    <div ref="choiceList" class="account-choice-list">
    <button v-for="account in filtered" :key="account.id" type="button" class="account-choice" :aria-label="`选择账户 ${account.name}`" :aria-pressed="account.id === selectedId" :style="continuityStyle(account.id === transitionId ? continuityName('account-log', account.id) : undefined)" @focus="revealChoice" @click="$emit('select', account)">
      <span class="choice-icon" aria-hidden="true"><DynamicIcon :icon="account.icon || 'wallet'" :size="18" /></span>
      <span class="choice-copy"><strong>{{ account.name }}</strong><small>{{ balancePresentation(account.current_balance, account.type).label }} ¥{{ money(balancePresentation(account.current_balance, account.type).amount) }}</small></span>
      <Check v-if="account.id === selectedId" :size="16" class="choice-check" aria-hidden="true" />
    </button>
    <p v-if="!filtered.length" class="choice-empty">没有匹配的账户</p>
    </div>
  </nav>
</template>
<style scoped>
.account-choices { min-width:0; }.account-search { display:flex; gap:8px; align-items:center; background:var(--ledger-surface-field); border:1px solid var(--ledger-control-line); border-radius:12px; padding:0 12px; min-height:44px; color:var(--ledger-text-secondary); margin-bottom:10px; }
.account-search input { width:100%; min-width:0; background:none; outline:none; font-size:13px; color:var(--ledger-text); caret-color:var(--ledger-action); min-height:44px; }
.account-search:focus-within { border-color:var(--ledger-focus-ring); background:var(--ledger-surface); }
.account-search:has(input:focus-visible) { outline:2px solid var(--ledger-focus-ring); outline-offset:2px; }
.account-search input:focus-visible { outline:none; }
.account-search input::-webkit-search-cancel-button { appearance:none; }
.account-search input::placeholder { color:var(--ledger-text-placeholder); opacity:1; }
.account-search>svg { flex:none; }
.account-search button { display:grid; place-items:center; flex:none; width:44px; height:44px; margin-right:-12px; border-radius:10px; }
.account-search button:active { color:var(--ledger-text); background:var(--ledger-action-subtle); }
.account-search button:focus-visible { outline:2px solid var(--ledger-focus-ring); outline-offset:-3px; }
.choice-count { padding:2px 6px 12px; font-size:12px; color:var(--ledger-text-secondary); }
.account-choice-list { position:relative; }
.is-searchable { display:flex; flex-direction:column; min-height:0; }
.is-searchable .account-search,.is-searchable .choice-count { flex:none; }
.is-searchable .account-choice-list { flex:0 1 auto; min-height:0; max-height:min(420px,52dvh); overflow:auto; overscroll-behavior:contain; padding:6px; margin:-6px; scrollbar-width:thin; scrollbar-color:var(--ledger-scroll-thumb) transparent; scroll-padding:6px; }
.is-searchable .account-choice { padding:12px 10px; min-height:72px; }
.is-searchable .choice-copy strong { font-size:14px; }
.is-searchable .choice-icon { width:36px; height:36px; background:var(--ledger-surface-subtle); border-radius:10px; }
.is-searchable .account-choice[aria-pressed=true] .choice-icon { background:transparent; }
@media(max-width:767px) { .account-search input { font-size:16px; } }
.account-choice { display:flex; align-items:center; gap:10px; width:100%; min-height:64px; padding:10px 9px; border:1px solid transparent; border-radius:12px; text-align:left; transition:background-color var(--ledger-motion-hover) var(--ledger-ease-standard),border-color var(--ledger-motion-hover) var(--ledger-ease-standard); }
.account-choice+.account-choice { margin-top:3px; }
.account-choice:active { background:var(--ledger-action-subtle); }
.account-choice[aria-pressed=true] { background:var(--ledger-selection); border-color:var(--ledger-selected-control); }
.account-choice:focus-visible { outline:2px solid var(--ledger-focus-ring); outline-offset:2px; }
.choice-icon { flex:none; display:grid; place-items:center; width:30px; height:32px; color:var(--ledger-text-secondary); }
.account-choice[aria-pressed=true] :is(.choice-icon,.choice-copy strong,.choice-copy small) { color:var(--ledger-selection-text); }
.choice-check { flex:none; color:var(--ledger-selection-text); }.choice-copy { flex:1; min-width:0; }
.choice-copy strong { display:block; font-size:13px; font-weight:500; overflow-wrap:anywhere; color:var(--ledger-text); }.choice-copy small { display:block; margin-top:4px; font-size:12px; color:var(--ledger-text-secondary); font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }.choice-empty { padding:30px 12px; color:var(--ledger-text-secondary); text-align:center; font-size:13px; }
@media(hover:hover) and (pointer:fine) {
  .account-choice:not([aria-pressed=true]):hover { background:var(--ledger-surface-subtle); }
  .account-search button:hover { color:var(--ledger-text); background:var(--ledger-action-subtle); }
}
@media(prefers-reduced-motion:reduce) { .account-choice { transition:none; } }
</style>
