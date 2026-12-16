import { computed, ref, watchEffect } from 'vue'
import { useQueryIdentity } from '@/platform/query'
import { formatLocalDate } from '@/utils/localDate'
import { readInventorySnoozes, snoozeInventoryAttention, type InventoryAttention, type SnoozedMap } from './attention'

export function useInventoryAttention(enabled: () => boolean) {
  const identity = useQueryIdentity()
  const owner = computed(() => String(identity.value.userId ?? ''))
  const snoozed = ref<SnoozedMap>({})
  const today = ref(formatLocalDate())
  watchEffect(cleanup => {
    const id = owner.value
    if (!enabled() || !id) { snoozed.value = {}; return }
    function refresh() {
      today.value = formatLocalDate()
      snoozed.value = readInventorySnoozes(id)
    }
    refresh()
    const timer = setInterval(refresh, 60000)
    window.addEventListener('storage', refresh)
    window.addEventListener('focus', refresh)
    cleanup(() => {
      clearInterval(timer)
      window.removeEventListener('storage', refresh)
      window.removeEventListener('focus', refresh)
    })
  })
  const snoozeError = ref('')
  function snooze(row: InventoryAttention) {
    snoozeError.value = ''
    try { snoozed.value = snoozeInventoryAttention(owner.value, row) }
    catch { snoozeError.value = '无法保存稍后提醒，请检查浏览器存储权限。' }
  }
  return { today, snoozed, snooze, snoozeError }
}
