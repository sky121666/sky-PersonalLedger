<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ScrollText } from '@lucide/vue'
import FinancePage from '@/design-system/components/FinancePage.vue'
import AccountLedger from '../components/AccountLedger.vue'
import { useAccountLogs } from '../useAccountLogs'
import { balancePresentation, money } from '../accountPresentation'
import { useAccount } from '../queries'
import { continuityName } from '@/design-system/continuity'
const route = useRoute(), router = useRouter()
const accountId = computed(() => route.params.id as string | undefined)
const accountQuery = useAccount(accountId)
const account = accountQuery.data
const accountFailed = accountQuery.isError
const { logs, loading, loaded, failed, failedPage, total, hasMore, reload, retry, more } = useAccountLogs(accountId, 50)
const currentBalance = computed(() => balancePresentation(account.value?.current_balance ?? 0, account.value?.type))
const loadAccount = () => accountQuery.refetch()
</script>
<template>
  <FinancePage :title="account ? account.name + ' 流水' : '账户流水'" :icon="ScrollText" :back-label="accountId ? '返回账户' : undefined" :continuity-name="accountId ? continuityName('account-log', accountId) : continuityName('account-log', 'all')" @back="router.push({ path: '/accounts', query: { account_id: accountId } })">
    <p v-if="accountFailed" role="alert" class="log-account-failure">账户信息加载失败，暂按原始余额显示。<button type="button" @click="loadAccount">重试账户信息</button></p>
    <div v-if="account" class="log-account-balance"><span>{{ currentBalance.label }}</span><strong>¥{{ money(currentBalance.amount) }}</strong></div>
    <AccountLedger :key="accountId || 'all'" :logs="logs" :loading="loading" :loaded="loaded" :failed="failed" :failed-page="failedPage" :total="total" :has-more="hasMore" :account-type="account?.type" :account-name="account?.name" :all-accounts="!accountId" @retry="retry" @more="more" @refresh="reload" />
  </FinancePage>
</template>
<style scoped>
.log-account-balance { display:flex; flex-wrap:wrap; align-items:baseline; gap:12px; margin-bottom:22px; font-variant-numeric:tabular-nums; }.log-account-balance span { color:var(--fp-secondary); font-size:13px; }.log-account-balance strong { font-size:26px; font-weight:550; overflow-wrap:anywhere; }
.log-account-failure { font-size:13px; color:var(--fp-secondary); padding-bottom:14px; }.log-account-failure button { min-height:44px; color:var(--fp-blue); margin-left:8px; }
</style>
