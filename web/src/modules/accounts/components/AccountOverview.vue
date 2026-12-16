<script setup lang="ts">
import { computed } from 'vue'
import { Wallet, CreditCard, TriangleAlert } from '@lucide/vue'
import { money } from '../accountPresentation'
const props = defineProps<{ netAssets: number; reportedNet?: number; totalAssets: number; totalLiabilities: number; hasArchived?: boolean }>()
const mismatch = computed(() => props.reportedNet != null && Math.round(props.reportedNet * 100) !== Math.round(props.netAssets * 100))
// Compare assets and liabilities on one scale. These are balances, not a budget or a trend.
const comparable = computed(() => !mismatch.value && [props.totalAssets, props.totalLiabilities].every(n => Number.isFinite(n) && n >= 0))
const scale = computed(() => Math.max(props.totalAssets, props.totalLiabilities))
const width = (amount: number) => `${scale.value > 0 ? Math.max(0, amount) / scale.value * 100 : 0}%`
const wideComparison = computed(() => [props.totalAssets, props.totalLiabilities].some(amount => money(amount).length > 11))
</script>
<template>
  <section class="asset-overview" aria-label="全部账户资产总览">
    <div class="asset-overview-body">
      <div class="asset-overview-net">
        <h2>账户净值</h2>
        <p class="asset-overview-value" :class="{ 'is-long': money(netAssets).length > 14 }"><span class="overview-currency">¥</span><strong>{{ money(netAssets) }}</strong></p>
        <span v-if="hasArchived" class="overview-scope">含已归档账户</span>
        <span class="overview-scope">仅账户余额</span>
        <p v-if="mismatch" class="overview-warning" role="status"><TriangleAlert :size="14" aria-hidden="true" />资产减负债与返回的净值 ¥{{ money(reportedNet!) }} 不一致，请核对账户。</p>
        <p v-else-if="netAssets < 0" class="overview-warning"><TriangleAlert :size="14" aria-hidden="true" />总负债高于总资产</p>
      </div>
      <dl class="asset-overview-comparison" :class="{ 'has-long-amount': wideComparison }">
        <div class="overview-metric">
          <dt><Wallet :size="15" aria-hidden="true" />总资产</dt><dd>¥{{ money(totalAssets) }}</dd>
          <div v-if="comparable" class="overview-track" aria-hidden="true"><span :style="{ width: width(totalAssets) }" /></div>
        </div>
        <div class="overview-metric is-liability">
          <dt><CreditCard :size="15" aria-hidden="true" />总负债</dt><dd>¥{{ money(totalLiabilities) }}</dd>
          <div v-if="comparable" class="overview-track" aria-hidden="true"><span :style="{ width: width(totalLiabilities) }" /></div>
        </div>
      </dl>
    </div>
  </section>
</template>
<style scoped>
.overview-warning { display:flex; gap:6px; align-items:flex-start; margin-top:8px; color:var(--ledger-error-text); font-size:12px; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.overview-warning svg { flex:none; margin-top:2px; }
.asset-overview { container:asset-overview / inline-size; min-width:0; border:1px solid var(--ledger-line); border-radius:var(--ledger-card-radius); color:var(--ledger-text); background:linear-gradient(115deg,var(--ledger-surface-raised),var(--ledger-surface) 62%); box-shadow:inset 0 1px 0 var(--ledger-highlight),var(--ledger-shadow-card); }
.asset-overview-body { display:grid; grid-template-columns:minmax(0,1.2fr) minmax(0,1fr); align-items:center; gap:36px; padding:24px 28px; }
.asset-overview-net { min-width:0; }
.asset-overview-net h2 { font-size:13px; font-weight:500; color:var(--ledger-text-secondary); line-height:1.5; }
.asset-overview-value { display:flex; align-items:baseline; gap:8px; margin-top:7px; font-variant-numeric:tabular-nums; line-height:1.15; letter-spacing:-.025em; }
.overview-currency { flex:none; font-size:19px; font-weight:400; color:var(--ledger-text-secondary); }
.asset-overview-value strong { min-width:0; font-size:clamp(26px,9cqi,40px); font-weight:600; overflow-wrap:anywhere; }
.asset-overview-value.is-long strong { font-size:clamp(16px,6.2cqi,30px); }
.overview-scope { display:block; margin-top:8px; color:var(--ledger-text-secondary); font-size:11px; }
.asset-overview-comparison { display:grid; gap:19px; min-width:0; }
.overview-metric { display:grid; grid-template-columns:auto minmax(0,1fr); align-items:baseline; column-gap:16px; row-gap:8px; min-width:0; }
.overview-metric dt { display:flex; align-items:center; gap:7px; font-size:12px; color:var(--ledger-text-secondary); white-space:nowrap; }
.overview-metric dd { text-align:right; color:var(--ledger-text); font-size:16px; font-weight:550; font-variant-numeric:tabular-nums; line-height:1.4; overflow-wrap:anywhere; }
.overview-track { grid-column:1/-1; height:4px; border-radius:2px; overflow:hidden; background:var(--ledger-line); }
.overview-track span { display:block; height:100%; border-radius:inherit; background:var(--ledger-series-1); }
.is-liability .overview-track span { background:var(--ledger-series-expense); }
@container asset-overview (max-width:600px) {
 .asset-overview-body { grid-template-columns:minmax(0,1fr); gap:14px; padding:16px 20px; }
 .asset-overview-net h2 { font-size:12px; }.asset-overview-value { margin-top:5px; }
 .asset-overview-comparison { grid-template-columns:repeat(2,minmax(0,1fr)); gap:22px; }
 .asset-overview-comparison.has-long-amount { grid-template-columns:minmax(0,1fr); gap:14px; }
 .overview-metric { grid-template-columns:minmax(0,1fr); gap:5px; }
 .overview-metric dd { text-align:left; font-size:15px; }.overview-track { margin-top:3px; height:3px; }
 .overview-metric dt { gap:6px; }.overview-metric dt svg { width:14px; height:14px; }
}
</style>
