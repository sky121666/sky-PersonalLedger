<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue'
import { Sun, Moon, Plus, ArrowUpRight } from '@lucide/vue'
import AccountOverview from '@/components/accounts/AccountOverview.vue'
import AccountCard from '@/components/accounts/AccountCard.vue'
import { money } from '@/modules/accounts/accountPresentation'
const dark = ref(new URLSearchParams(location.search).get('theme') === 'dark')
const old = ref(false), state = ref('normal')
const amounts = computed(() => state.value === 'negative' ? [2600, 4280] : state.value === 'zero' ? [0, 0] : state.value === 'long' ? [987654321098.12, 654321098765.98] : [38340.5, 4280])
watchEffect(() => document.documentElement.classList.toggle('dark', dark.value))
</script>
<template>
 <div class="preview-controls"><span>账户总览 · 合成数据原型</span><button @click="old = !old">{{ old ? '看优化版' : '对比原版' }}</button><select v-model="state" aria-label="演示数据"><option value="normal">正常资产</option><option value="negative">负净资产</option><option value="zero">零余额</option><option value="long">长金额</option></select><button :aria-label="dark ? '切换浅色' : '切换深色'" @click="dark = !dark"><Sun v-if="dark" :size="18" /><Moon v-else :size="18" /></button></div>
 <main class="finance-page preview-page"><header><h1>账户 <small>4 个账户</small></h1><button aria-label="添加账户示意" disabled><Plus :size="19" /></button></header>
  <div v-if="old" class="original-overview"><div v-for="(label,i) in ['净资产','总资产','总负债']"><span>{{ label }}</span><strong>¥{{ money([amounts[0]! - amounts[1]!, ...amounts][i]!) }}</strong></div></div>
  <AccountOverview v-else :net-assets="amounts[0]! - amounts[1]!" :total-assets="amounts[0]!" :total-liabilities="amounts[1]!" />
  <div class="preview-wallet"><aside><AccountCard compact name="日常银行卡" type-label="银行卡" icon="landmark" color="#007aff" balance="14,600.50" bank-card /><div class="preview-account">日常银行卡 <span>¥14,600.50</span></div><div class="preview-account">家庭信用卡 <span>欠款 ¥4,280.00</span></div></aside><section class="preview-ledger"><h2>余额流水 <small>日常银行卡</small></h2><p class="preview-date">今天</p><div v-for="(n,i) in [58.9,180,32]" class="preview-row"><ArrowUpRight :size="16" /><div>支出<small>13:55</small></div><strong>−¥{{ money(n) }}<small>当前余额 ¥{{ money([14600.5,14659.4,14839.4][i]!) }}</small></strong></div></section></div>
 </main>
</template>
<style scoped>
.preview-controls { display:flex; align-items:center; justify-content:center; flex-wrap:wrap; gap:12px; padding:12px; font-size:12px; color:var(--text-secondary); }.preview-controls button,.preview-controls select { display:flex; align-items:center; min-height:36px; padding:0 10px; border-radius:9px; border:1px solid #8883; }.preview-controls select { background:transparent; }
.preview-page { max-width:816px; margin:auto; padding:26px 24px 60px; color:var(--fp-ink); }.preview-page>header { display:flex; justify-content:space-between; align-items:center; margin-bottom:22px; }.preview-page h1 { font-size:23px; font-weight:600; }.preview-page h1 small { font-size:12px; font-weight:400; color:var(--fp-secondary); margin-left:8px; }.preview-page header button { width:44px; height:44px; display:grid; place-items:center; border-radius:13px; background:var(--fp-soft); }
.preview-wallet { display:grid; grid-template-columns:280px minmax(0,1fr); gap:24px; align-items:start; margin-top:24px; }.preview-wallet>aside { min-width:0; }.preview-account { padding:18px 10px; font-size:13px; }.preview-account span { display:block; font-size:12px; color:var(--fp-secondary); margin-top:5px; }
.preview-ledger { padding:20px; border-radius:20px; background:var(--fp-surface); border:1px solid var(--fp-line); }.preview-ledger h2 { font-size:15px; font-weight:600; }.preview-ledger small { display:block; font-size:11px; font-weight:400; color:var(--fp-secondary); margin-top:5px; }.preview-date { color:var(--fp-secondary); font-size:11px; border-top:1px solid var(--fp-line); padding-top:15px; margin-top:15px; }.preview-row { display:flex; align-items:center; gap:12px; padding:17px 0; border-bottom:1px solid var(--fp-line); font-size:13px; }.preview-row:last-child { border:0; }.preview-row strong { margin-left:auto; text-align:right; font-size:13px; font-weight:500; color:var(--fp-red); }
.original-overview { display:flex; gap:30px; padding:6px 0 24px; border-bottom:1px solid var(--fp-line); }.original-overview>div { flex:1; min-width:0; }.original-overview span { display:block; font-size:12px; color:var(--fp-secondary); margin-bottom:7px; }.original-overview strong { font-size:21px; font-weight:550; overflow-wrap:anywhere; }
@media(max-width:700px) { .preview-page { padding:20px 16px 40px; }.preview-wallet { grid-template-columns:minmax(0,1fr); gap:20px; }.preview-wallet>aside { max-width:310px; width:100%; margin:auto; }.preview-account { display:none; }.original-overview { flex-wrap:wrap; gap:14px; }.original-overview strong { font-size:17px; } }
</style>
