<script setup lang="ts">
import { ref } from 'vue'
import { Bookmark as BookmarkIcon, ChevronDown, ExternalLink, Trash2 } from '@lucide/vue'
import { uiFinanceButton, uiFinanceIconButton, uiFinanceMuted, uiPlainInput, uiErrorText } from '@/design-system/uiClasses'
import { bookmark, ledgerOrigin, type Bookmark } from './ledgerBookmarks'

const key = 'ledger.bookmarks.v1'
const items = ref<Bookmark[]>([])
const name = ref('')
const address = ref('')
const error = ref('')
let snapshot: string | null

function load() {
  error.value = ''
  items.value = []
  try {
    const raw = localStorage.getItem(key)
    const parsed = raw === null ? [] : JSON.parse(raw)
    if (!Array.isArray(parsed)) throw new Error()
    const verified: Bookmark[] = []
    for (const row of parsed) verified.push(bookmark(row.name, row.origin, verified))
    items.value = verified
    snapshot = raw
    return true
  } catch {
    error.value = '无法读取本机收藏，原记录已保留'
    return false
  }
}

function current() {
  try {
    if (localStorage.getItem(key) === snapshot) return true
    if (load()) error.value = '收藏已更新，请重新核对'
  } catch { error.value = '无法读取本机收藏' }
  return false
}

function save(next: Bookmark[]) {
  try {
    const raw = JSON.stringify(next)
    localStorage.setItem(key, raw)
    snapshot = raw
    items.value = next
    error.value = ''
    return true
  } catch {
    error.value = '保存失败，请检查浏览器存储权限'
    return false
  }
}

function add() {
  if (!load()) return
  try {
    if (save([...items.value, bookmark(name.value, address.value, items.value)])) {
      name.value = address.value = ''
    }
  } catch (e) { error.value = (e as Error).message }
}

function openLedger(item: Bookmark) {
  if (!current()) return
  try {
    window.open(ledgerOrigin(item.origin), '_blank', 'noopener,noreferrer')
  } catch { error.value = '无法打开，请核对地址和浏览器权限' }
}
</script>

<template>
  <details class="px-4" @toggle="load">
    <summary class="flex cursor-pointer items-center gap-3 py-3">
      <BookmarkIcon :size="18" aria-hidden="true" />
      <span class="flex-1">常用账本</span>
      <ChevronDown :size="16" aria-hidden="true" />
    </summary>
    <p :class="uiFinanceMuted">仅保存在此浏览器。请核对域名，在新标签页独立登录。</p>
    <ul>
      <li v-for="item in items" :key="item.origin" class="flex items-center gap-2 py-2">
        <button type="button" class="min-w-0 flex-1 text-left break-all" @click="openLedger(item)">
          <bdi>{{ item.name }}</bdi> <ExternalLink class="inline" :size="14" aria-hidden="true" />
          <span class="block" dir="ltr" :class="uiFinanceMuted">{{ item.origin }}</span>
        </button>
        <button type="button" :class="uiFinanceIconButton" :aria-label="`移除${item.name}`" @click="current() && save(items.filter(row => row.origin !== item.origin))">
          <Trash2 :size="16" aria-hidden="true" />
        </button>
      </li>
    </ul>
    <form class="grid gap-2 py-3" autocomplete="off" @submit.prevent="add">
      <input v-model="name" :class="uiPlainInput" aria-label="账本名称" placeholder="账本名称" maxlength="40" required>
      <input v-model="address" :class="uiPlainInput" aria-label="账本地址" placeholder="https://ledger.example.com" inputmode="url" spellcheck="false" required>
      <p v-if="error" role="alert" :class="uiErrorText">{{ error }}</p>
      <button :class="uiFinanceButton" type="submit">收藏地址</button>
    </form>
  </details>
</template>
