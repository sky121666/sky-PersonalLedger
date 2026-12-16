import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { authApi } from '@/modules/identity'
import { useQueryIdentity } from '@/platform/query'
import { sameQueryIdentity } from '@/platform/query/keys'
import { useAuthStore } from '@/stores/auth'
import { transactionCommands } from './commands'
import { ledgerStamp, offlineChanged, offlineQueue, type OfflineEntry } from './offlineQueue'
import { useTemplateOptions } from './useTransactionOptions'

export function useOfflineShelf() {
  const identity = useQueryIdentity()
  const auth = useAuthStore()
  // Keep the exact owner-scoped account and category queries available when
  // the editor hasn't been opened yet, including after query GC on other pages.
  const options = useTemplateOptions()
  const queued = ref<OfflineEntry[]>([])
  const syncing = ref(false)
  const problem = ref('')
  const stamp = ref<string | null>(null)
  const now = ref(Date.now())
  const online = ref(navigator.onLine !== false)
  let request = 0
  let run = 0
  let disposed = false
  let channel: BroadcastChannel | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const needsReview = computed(() => queued.value.some(item =>
    item.stamp !== stamp.value || (item.review && item.state === 'waiting') || ['unknown', 'rejected'].includes(item.state)
    || item.state === 'sending' && item.deadline <= now.value))
  function label(item: OfflineEntry) {
    if (item.stamp !== stamp.value) return '账本已变化或无法确认，暂停同步'
    if (item.state === 'sending') return item.deadline > now.value ? '同步中' : '结果未知，请核对明细'
    if (item.state === 'rejected') return '未入账 · ' + item.message
    if (item.review && item.state === 'waiting') {
      const account = options.data.value.accounts.find(row => row.id === item.payload.account_id)
      const category = options.data.value.categories.find(row => row.id === item.payload.category_id && row.type === item.payload.type)
      return [account?.name || '账户待确认', category?.name || '分类待确认'].join(' · ')
    }
    return item.message || '待同步'
  }
  function retryable(item: OfflineEntry) {
    return item.stamp === stamp.value && (item.state !== 'sending' || item.deadline <= now.value)
  }
  async function refresh(manual?: OfflineEntry, readOnly = false) {
    const ticket = ++request
    const owner = { ...identity.value }
    const current = () => !disposed && auth.isLoggedIn && sameQueryIdentity(owner, identity.value)
    if (!current() || !owner.userId) return
    const queue = offlineQueue(owner)
    try {
      const records = await queue.list()
      if (!current() || ticket !== request) return
      queued.value = records
      now.value = Date.now()
      clearTimeout(timer)
      if (!records.length) { problem.value = ''; return }
      const deadlines = records.filter(item => item.state === 'sending' && item.deadline > now.value)
      if (deadlines.length) timer = setTimeout(schedule, Math.min(...deadlines.map(item => item.deadline)) - now.value + 100)
      stamp.value = null
      stamp.value = ledgerStamp(owner)
      const batch = records.filter(item => retryable(item) && (manual
        ? item.key === manual.key && JSON.stringify(item) === JSON.stringify(manual)
        : item.state === 'waiting' && !item.review))
      if (readOnly || !batch.length || !online.value || syncing.value) return
      syncing.value = true
      const active = ++run
      problem.value = ''
      try {
        const profile = await authApi.getProfile()
        if (!current() || profile.id !== owner.userId) throw Error('无法确认当前用户')
        for (const item of batch) {
          if (!current() || !online.value) break
          const changed = await queue.send(item, () => current() && online.value, payload => transactionCommands.create(owner, payload), !!manual)
          if (changed) channel?.postMessage('changed')
        }
        if (current()) {
          syncing.value = false
          void refresh(undefined, true)
        }
      } finally {
        if (active === run) syncing.value = false
      }
    } catch {
      if (current()) problem.value = '同步暂停，原记录已保留'
    }
  }
  function schedule() {
    online.value = navigator.onLine !== false
    void refresh()
  }
  watch(identity, () => {
    request++
    run++
    syncing.value = false
    queued.value = []
    problem.value = ''
    schedule()
  }, { flush: 'sync' })
  onMounted(() => {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('personal-ledger:offline-transactions')
      channel.onmessage = schedule
    }
    for (const event of ['online', 'offline', 'focus', offlineChanged]) window.addEventListener(event, schedule)
    schedule()
  })
  onBeforeUnmount(() => {
    disposed = true
    clearTimeout(timer)
    channel?.close()
    for (const event of ['online', 'offline', 'focus', offlineChanged]) window.removeEventListener(event, schedule)
  })
  return { queued, syncing, problem, needsReview, label, retryable, online, refresh }
}
