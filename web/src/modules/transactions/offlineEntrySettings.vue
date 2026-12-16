<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { currentQueryIdentity } from '@/platform/query'
import { offlinePath, offlineShellReady, permissionKey, supportsOfflineEntry } from '@/offlineEntry'
import { disableOfflineEntry, enableOfflineEntry, offlineAccess } from './offlineAccess'

const auth = useAuthStore()
const available = supportsOfflineEntry()
const enabled = ref(false)
const ready = ref(false)
const busy = ref(false)
const message = ref('')
let disposed = false
let ticket = 0
async function refresh() {
  if (!available) return
  const id = ++ticket
  const active = await offlineAccess(currentQueryIdentity()).catch(() => false)
  const cached = active && await offlineShellReady().catch(() => false)
  if (!disposed && ticket === id) {
    enabled.value = active
    ready.value = cached
  }
}
async function toggle() {
  if (busy.value) return
  busy.value = true
  message.value = ''
  const disabling = enabled.value
  try {
    if (disabling) await disableOfflineEntry(true)
    else await enableOfflineEntry(() => !disposed && auth.isLoggedIn && !auth.sessionUnavailable)
  } catch {
    message.value = disabling ? '未能完整清理离线入口，请重试。' : '开启失败，请确认网络、账户、分类和浏览器存储权限后重试。'
  } finally {
    await refresh()
    busy.value = false
  }
}
const events = ['focus', 'storage', permissionKey]
onMounted(() => {
  void refresh()
  events.forEach(event => window.addEventListener(event, refresh))
})
onBeforeUnmount(() => {
  disposed = true
  events.forEach(event => window.removeEventListener(event, refresh))
})
</script>

<template>
  <section v-if="available" class="space-y-2 py-3">
    <h3 class="font-medium">离线记账</h3>
    <p class="text-sm text-secondary">仅在私人设备开启。7 天内无需登录即可看到本机保存的账户和分类名称、暂存无附件收支。退出登录后关闭，待核对记录保留。</p>
    <p v-if="enabled && !ready" role="alert" class="text-sm">离线文件已失效，请关闭后重新开启。</p>
    <p v-if="ready" class="text-sm">请收藏下方入口，断网时从书签打开。联网后回主站逐笔核对补传。</p>
    <div class="flex flex-wrap items-center gap-x-4">
      <a v-if="ready" class="inline-flex min-h-11 items-center text-primary" :href="offlinePath">打开离线记账</a>
      <button type="button" class="min-h-11 text-primary disabled:opacity-50" :disabled="busy" @click="toggle">
        {{ busy ? '处理中…' : enabled ? '关闭离线记账' : '在此设备开启' }}
      </button>
    </div>
    <p v-if="message" role="alert" class="text-sm">{{ message }}</p>
  </section>
</template>
