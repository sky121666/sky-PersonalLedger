<script setup lang="ts">
import { computed } from 'vue'
import dayjs from 'dayjs'
import { ArrowDownLeft, ArrowUpRight, ChevronDown, RefreshCw, ScrollText } from '@lucide/vue'
import FinanceListFooter from '@/design-system/components/FinanceListFooter.vue'
import { continuityStyle } from '@/design-system/continuity'
import { balancePresentation, logPresentation, logTypeLabel, money } from '../accountPresentation'
import type { AccountLog } from '../logApi'
const props = defineProps<{
  logs: AccountLog[]; loading: boolean; loaded: boolean; failed: boolean; failedPage: number
  total: number; hasMore: boolean; accountType?: string; accountName?: string; allAccounts?: boolean; continuityName?: string
}>()
defineEmits<{ retry: []; more: []; refresh: [] }>()
const groups = computed(() => {
  const rows = props.logs.map(log => ({ log, display: logPresentation(log, props.accountType) }))
  const groups: { date: string; rows: typeof rows }[] = []
  for (const row of rows) {
    const date = dayjs(row.log.created_at).format('YYYY年M月D日')
    const last = groups[groups.length - 1]
    if (last?.date === date) last.rows.push(row)
    else groups.push({ date, rows: [row] })
  }
  return groups
})
function balance(value: number) { const info = balancePresentation(value, props.accountType); return `${info.label.replace(/^当前/, '')} ¥${money(info.amount)}` }
</script>
<template>
  <section class="account-ledger" aria-label="账户余额流水" :aria-busy="loading">
    <header class="ledger-heading">
      <div><h2 :style="continuityStyle(continuityName)">余额流水</h2><p>{{ allAccounts ? '所有账户' : accountName || '当前账户' }}<template v-if="loaded"> · {{ total }} 条记录</template></p></div>
      <button type="button" class="finance-icon-button ledger-refresh" aria-label="刷新流水" :disabled="loading" :aria-busy="loading" @click="$emit('refresh')"><RefreshCw :size="16" :class="{ 'ledger-loading-spinner': loading }" aria-hidden="true" /></button>
    </header>
    <div v-if="failed && failedPage === 1" class="ledger-state finance-notice is-error" role="alert">
      <ScrollText :size="24" aria-hidden="true" /><h3>流水暂时无法加载</h3>
      <p>{{ loaded ? '已加载记录仍保留，可重新尝试。' : '账户仍可切换，请稍后重试。' }}</p>
      <button type="button" class="finance-button" aria-label="重新加载流水" :disabled="loading" :aria-busy="loading" @click="$emit('retry')">{{ loading ? '正在加载流水…' : '重新加载流水' }}</button>
    </div>
    <div v-else-if="!loaded && loading" class="ledger-state" role="status"><p>正在加载流水…</p></div>
    <div v-else-if="loaded && !logs.length && !failed" class="ledger-state"><ScrollText :size="24" aria-hidden="true" /><h3>暂无余额流水</h3><p>记账、转账或余额调整后，会在这里留下记录。</p></div>
    <p v-if="loaded && loading && !failed" class="ledger-loading" role="status">正在更新流水…</p>
    <div class="ledger-groups">
      <section v-for="group in groups" :key="group.date" class="ledger-date-group">
        <h3>{{ group.date }}</h3>
        <details v-for="{ log, display } in group.rows" :key="log.id" class="ledger-row" :data-log-id="log.id">
          <summary>
            <span class="ledger-row-icon" aria-hidden="true"><ArrowDownLeft v-if="display.tone === 'positive'" :size="16" /><ArrowUpRight v-else :size="16" /></span>
            <span class="ledger-row-copy"><strong>{{ display.label }}</strong><small>{{ dayjs(log.created_at).format('HH:mm') }}<template v-if="allAccounts && log.account"> · {{ log.account.name }}</template></small></span>
            <span class="ledger-row-money" :class="display.tone"><strong>{{ display.sign }}¥{{ money(display.amount) }}</strong><small>变动后{{ balance(log.balance_after) }}</small></span>
            <ChevronDown :size="13" class="ledger-disclosure" aria-hidden="true" />
          </summary>
          <div class="ledger-row-detail">
            <dl><dt>记录类型</dt><dd>{{ logTypeLabel(log.type) }}</dd><dt>变动前</dt><dd>{{ balance(log.balance_before) }}</dd><dt>变动后</dt><dd>{{ balance(log.balance_after) }}</dd><dt>时间</dt><dd>{{ dayjs(log.created_at).format('YYYY-MM-DD HH:mm:ss') }}</dd></dl>
            <p v-if="log.remark">{{ log.remark }}</p>
            <RouterLink v-if="log.debt_operation_id" :to="{ path: '/reminders', query: { operation_id: log.debt_operation_id } }" :aria-label="`查看分期凭证 ${log.id}`">查看分期凭证</RouterLink>
          </div>
        </details>
      </section>
    </div>
    <FinanceListFooter v-if="loaded && logs.length && !(failed && failedPage === 1)" label="流水列表加载" :count="logs.length" :has-more="hasMore" :loading="loading" :error="failed ? '更多流水加载失败，已加载的流水仍保留。' : ''" retry-label="重新加载流水" @more="failed ? $emit('retry') : $emit('more')" />
  </section>
</template>
<style scoped>
.account-ledger { min-width:0; color:var(--ledger-text); background:var(--ledger-surface); border:1px solid var(--ledger-line); border-radius:var(--ledger-card-radius); overflow:hidden; }
.ledger-heading { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:17px 20px 12px; }
.ledger-heading h2 { font-size:15px; font-weight:600; color:var(--ledger-text); }
.ledger-heading p { font-size:12px; color:var(--ledger-text-secondary); margin-top:4px; overflow-wrap:anywhere; }
.ledger-loading { padding:0 20px 12px; color:var(--ledger-text-secondary); font-size:12px; }
.ledger-groups { padding:0 20px; }
.ledger-date-group>h3 { padding:13px 0 7px; font-size:11px; color:var(--ledger-text-secondary); border-top:1px solid var(--ledger-divider); }
.ledger-row { border-bottom:1px solid var(--ledger-divider); }
.ledger-row:last-child { border-bottom:0; }
.ledger-row summary { list-style:none; display:flex; align-items:flex-start; gap:9px; padding:14px 0; min-height:68px; cursor:pointer; }
.ledger-row summary::-webkit-details-marker { display:none; }
.ledger-row summary:focus-visible { outline:2px solid var(--ledger-focus-ring); outline-offset:2px; border-radius:5px; }
.ledger-row-icon { flex:none; display:grid; place-items:center; width:30px; height:30px; border-radius:9px; background:var(--ledger-surface-subtle); color:var(--ledger-text-secondary); }
.ledger-row-copy { flex:1; min-width:0; }
.ledger-row strong { display:block; font-size:13px; font-weight:550; line-height:1.5; overflow-wrap:anywhere; }
.ledger-row small { display:block; font-size:11px; color:var(--ledger-text-secondary); margin-top:4px; line-height:1.5; overflow-wrap:anywhere; }
.ledger-row-money { text-align:right; max-width:57%; min-width:0; color:var(--ledger-neutral); font-variant-numeric:tabular-nums; }
.ledger-row-money.positive strong { color:var(--ledger-income); }.ledger-row-money.negative strong { color:var(--ledger-expense); }
.ledger-disclosure { flex:none; margin-top:4px; color:var(--ledger-text-secondary); transition:transform var(--ledger-motion-hover) var(--ledger-ease-standard); }
.ledger-row[open] .ledger-disclosure { transform:rotate(180deg); }
.ledger-row-detail { padding:0 0 16px 39px; font-size:12px; color:var(--ledger-text-secondary); line-height:1.7; overflow-wrap:anywhere; }
.ledger-row-detail dl { display:grid; grid-template-columns:auto minmax(0,1fr); gap:5px 12px; }.ledger-row-detail dd { text-align:right; color:var(--ledger-text); font-variant-numeric:tabular-nums; }
.ledger-row-detail p { margin-top:10px; white-space:pre-wrap; }.ledger-row-detail a { display:inline-flex; align-items:center; min-height:44px; color:var(--ledger-link); }
.ledger-state { display:flex; align-items:center; justify-content:center; flex-direction:column; min-height:220px; gap:10px; padding:24px; text-align:center; color:var(--ledger-text-secondary); font-size:12px; }
.ledger-state h3 { font-size:14px; font-weight:550; color:var(--ledger-text); }
.ledger-state.is-error { margin:0 20px 16px; color:var(--ledger-error-text); }
.ledger-state.is-error h3 { color:inherit; }
:deep(.finance-list-footer) { margin:0; padding:14px 20px; }
@media(max-width:359px) { .ledger-heading { padding:13px 14px 8px; }.ledger-groups { padding:0 14px; }.ledger-row-icon { display:none; }.ledger-row-detail { padding-left:0; } }
@media(prefers-reduced-motion:reduce) { .ledger-disclosure { transition:none; } }
</style>
