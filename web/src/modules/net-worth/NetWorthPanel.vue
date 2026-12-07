<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { ledgerQueryClient, useQueryIdentity } from '@/platform/query'
import { netWorthQueries } from './queries'
import { formatMoney as money } from '@/shared/formatMoney'
import { retryWithFocus } from '@/design-system/retryFocus'
const NetWorthReviewDialog = defineAsyncComponent(() => import('./NetWorthReviewDialog.vue'))

const identity = useQueryIdentity()
const query = useQuery(computed(() => netWorthQueries.current(identity.value)), ledgerQueryClient)
const data = computed(() => query.data.value ?? null)
const loading = query.isFetching
const error = computed(() => query.isError.value ? '扩展净值暂不可用，请重新加载后核对。账户净值仍按账户余额展示。' : '')
const reviewing = ref(false)
const trigger = ref<HTMLElement | null>(null)
const panel = ref<HTMLElement | null>(null)

async function load() {
  await query.refetch()
}

function refreshReview(event: Event, destination: HTMLElement | null) {
  return retryWithFocus(event, load, () => destination)
}

function saved() {
  reviewing.value = false
}
</script>

<template>
  <section ref="panel" tabindex="-1" class="net-worth-panel" aria-label="当前扩展金融净值" :aria-busy="loading">
    <div class="net-worth-heading">
      <div><h2>扩展金融净值</h2></div>
      <button v-if="data && !error" ref="trigger" type="button" class="net-worth-link" :disabled="loading" @click="reviewing = true">核对净值来源</button>
    </div>
    <div v-if="error" class="net-worth-error" role="status">
      <p>{{ error }}</p><button type="button" :disabled="loading" class="net-worth-link" @click="retryWithFocus($event, load, () => panel)">重新加载扩展净值</button>
    </div>
    <p v-else-if="loading" role="status" class="net-worth-note">扩展净值核对中…</p>
    <template v-else-if="data">
      <div class="net-worth-metrics">
        <div class="net-worth-primary"><span>当前净值</span><strong data-testid="extended-net-worth">{{ data.extended_net_worth === null ? '待核对' : `¥${money(data.extended_net_worth)}` }}</strong></div>
        <div v-if="data.coverage === 'pending'"><span>已确认范围小计</span><strong data-testid="confirmed-net-worth">¥{{ money(data.confirmed_net_worth) }}</strong></div>
        <p v-if="data.coverage === 'pending'" class="net-worth-coverage">{{ data.pending_count }} 项待核对 · 小计不代表完整净值</p>
        <p v-else class="net-worth-coverage">支持范围内的来源已核对</p>
      </div>
      <details class="net-worth-details">
        <summary>计算范围</summary>
        <p class="net-worth-note">当前账户与显式确认的独立应收应付。账户内计划与提醒只作分解；不含物品估值和未来预计利息。</p>
        <p class="net-worth-note">付款等余额变化后，原确认会失效并需要重新核对。此口径不回填历史。</p>
      </details>
    </template>
  </section>
  <NetWorthReviewDialog v-if="reviewing && data" :snapshot="data" :loading="loading" :refresh-error="error" :return-focus="trigger" :fallback-focus="panel"
    @close="reviewing = false" @saved="saved" @refresh="refreshReview" />
</template>

<style scoped>
.net-worth-panel { min-width:0; padding:18px 22px; border:1px solid var(--ledger-line); border-radius:var(--ledger-card-radius); background:var(--ledger-surface); color:var(--ledger-text); box-shadow:var(--ledger-shadow-card); }
.net-worth-heading { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px 14px; }
.net-worth-heading h2 { font-size:13px; font-weight:600; }.net-worth-note { color:var(--ledger-text-secondary); font-size:12px; line-height:1.7; }
.net-worth-link { min-height:var(--ledger-control-height); max-width:100%; padding:4px 0; color:var(--ledger-link); font-size:12px; font-weight:500; overflow-wrap:anywhere; border-radius:var(--ledger-control-radius); }
.net-worth-link:disabled { color:var(--ledger-text-disabled); cursor:default; }
.net-worth-link:not(:disabled):hover { color:var(--ledger-action-hover); text-decoration:underline; }
.net-worth-link:not(:disabled):active { color:var(--ledger-action-pressed); }
.net-worth-link:focus-visible,.net-worth-panel:focus-visible { outline:2px solid var(--ledger-focus-ring); outline-offset:3px; }
.net-worth-metrics { display:flex; align-items:baseline; flex-wrap:wrap; gap:12px 30px; margin:10px 0; }
.net-worth-metrics>div { display:grid; gap:3px; min-width:0; max-width:100%; }.net-worth-metrics span { color:var(--ledger-text-secondary); font-size:11px; }
.net-worth-metrics strong { font-size:18px; font-weight:600; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.net-worth-metrics .net-worth-primary strong { font-size:26px; }
.net-worth-coverage { color:var(--ledger-text-secondary); font-size:12px; }.net-worth-error { color:var(--ledger-error-text); font-size:12px; line-height:1.7; overflow-wrap:anywhere; }
.net-worth-details summary { width:fit-content; min-height:var(--ledger-control-height); align-content:center; color:var(--ledger-text-secondary); font-size:12px; cursor:pointer; }
.net-worth-details summary:focus-visible { outline:2px solid var(--ledger-focus-ring); outline-offset:2px; border-radius:4px; }
.net-worth-details p { margin-top:6px; }
@media(max-width:600px) { .net-worth-panel { padding:14px 18px; }.net-worth-heading { align-items:flex-start; }.net-worth-metrics { gap:10px 22px; }.net-worth-metrics strong { font-size:17px; } }
</style>
