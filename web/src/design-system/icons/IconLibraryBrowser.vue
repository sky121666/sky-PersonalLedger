<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { Search, X, Check } from '@lucide/vue'
import IconifyGlyph from './IconifyGlyph.vue'
import { commonIcons, findIcons, getCollections, iconQuery, validIcon, type IconCollection } from './iconLibrary'

const props = withDefaults(defineProps<{ selected?: string; maxIdLength?: number; defaultIcons?: string[]; color?: string }>(), { selected: '', maxIdLength: 120 })
const emit = defineEmits<{ select: [id: string] }>()
const query = ref(''), prefix = ref(''), libraryQuery = ref('')
function defaultOptions() {
  const options = props.defaultIcons ?? commonIcons
  return validIcon(props.selected) ? [props.selected, ...options.filter(id => id !== props.selected)] : options
}
const icons = ref(defaultOptions()), collections = ref<Record<string, IconCollection>>({})
const error = ref(''), collectionError = ref(''), loading = ref(false), more = ref(false)
const searchInput = ref<HTMLInputElement | null>(null)
const searched = ref(false)
const failedImages = ref(new Set<string>()), imageRetry = ref(0)
function imageState(id: string, state: string) {
  if (state === 'failed') failedImages.value.add(id)
  else failedImages.value.delete(id)
}
const safeColor = computed(() => /^#[\da-f]{6}$/i.test(props.color || '') ? props.color : undefined)
let generation = 0, alive = true
const displayedCollections = computed(() => Object.entries(collections.value).filter(([id, c]) => `${id} ${c.name}`.toLowerCase().includes(libraryQuery.value.trim().toLowerCase())).sort((a, b) => a[1].name.localeCompare(b[1].name)))
const library = computed(() => collections.value[prefix.value || props.selected.split(':')[0]!])
const licenseURL = computed(() => { try { const url = new URL(library.value?.license?.url || ''); return url.protocol === 'https:' ? url.href : '' } catch { return '' } })
onMounted(loadLibraries)
onBeforeUnmount(() => { alive = false; generation++ })
async function loadLibraries() {
  collectionError.value = ''
  try { const result = await getCollections(); if (alive) collections.value = result }
  catch { if (alive) collectionError.value = '图标库目录暂不可用，仍可搜索或选择常用图标。' }
}
async function search(append = false) {
  const ticket = ++generation, requestedQuery = query.value, requestedPrefix = prefix.value
  loading.value = true; error.value = ''
  try {
    const result = !requestedQuery.trim() && !requestedPrefix
      ? { icons: defaultOptions(), more: false }
      : await findIcons(requestedQuery, requestedPrefix, append ? icons.value.length : 0)
    if (ticket !== generation) return
    icons.value = append ? [...new Set([...icons.value, ...result.icons])] : result.icons
    more.value = result.more; searched.value = true
    if (result.collections) collections.value = { ...collections.value, ...result.collections }
  } catch { if (ticket === generation) error.value = '图标加载失败，请重试；也可以切换到常用图标或表情。' }
  finally { if (ticket === generation) loading.value = false }
}
function clearSearch() { query.value = ''; void search(); searchInput.value?.focus() }
function reset() { prefix.value = ''; libraryQuery.value = ''; clearSearch() }
function select(id: string) { if (validIcon(id) && id.length <= props.maxIdLength) emit('select', id) }
</script>

<template>
  <div class="icon-library-browser">
    <form class="library-search" @submit.prevent="search()">
      <div class="library-search-field"><Search :size="17" aria-hidden="true" /><input ref="searchInput" v-model="query" aria-label="搜索图标" type="search" placeholder="中文 / 英文 / 图标 ID" maxlength="120" autocomplete="off" />
        <button v-if="query" type="button" aria-label="清除图标搜索" @click="clearSearch"><X :size="16" /></button></div>
      <button type="submit" class="finance-button" :disabled="loading">搜索</button>
    </form>
    <p v-if="iconQuery(query) !== query.trim().toLowerCase()" class="library-caption">搜索词：{{ iconQuery(query) }}</p>
    <details class="library-directory"><summary>全部图标库 · {{ Object.keys(collections).length }} 个可用库</summary>
      <label>筛选图标库<input v-model="libraryQuery" placeholder="如 Material、Tabler" /></label>
      <label>浏览图标库<select aria-label="浏览图标库" v-model="prefix" @change="search()"><option value="">全部图标库 / 常用</option><option v-for="[id, c] in displayedCollections" :key="id" :value="id">{{ c.name }} · {{ c.total }}</option></select></label>
    </details>
    <p v-if="collectionError" role="status" class="library-caption">{{ collectionError }} <button type="button" class="library-link" @click="loadLibraries">重试目录</button></p>
    <p v-if="error" role="alert" class="library-error">{{ error }} <button type="button" class="library-link" @click="search()">重试</button></p>
    <p v-if="loading" role="status" class="library-caption">正在加载图标…</p>
    <div v-if="!error && !loading" class="library-results" aria-label="图标结果">
      <button v-for="id in icons" :key="id" type="button" :aria-label="id" :title="id.length > maxIdLength ? '图标名称过长，请选择其他图标' : id" :disabled="id.length > maxIdLength" :aria-pressed="selected === id" @click="select(id)">
        <IconifyGlyph :icon="id" :size="26" :style="{ color: safeColor }" :retry="imageRetry" lazy @state="imageState(id, $event)" /><Check v-if="selected === id" :size="12" class="library-selected" aria-hidden="true" />
      </button>
    </div>
    <p v-if="!loading && !error && icons.some(id => failedImages.has(id))" role="status" class="library-caption">部分图标图片暂不可用，可稍后重试或使用常用图标、表情。 <button type="button" class="library-link" @click="imageRetry++">重试图片</button></p>
    <div v-if="!loading && !error && !icons.length" class="library-empty" role="status">没有匹配的图标<p>可换一个词，或浏览图标库。</p><button type="button" class="finance-button" @click="reset">返回常用图标</button></div>
    <button v-if="more && !error" type="button" class="finance-button" :disabled="loading" @click="search(true)">加载更多图标</button>
    <p v-if="!searched && !query && !prefix" class="library-caption">先搜名称，也可以展开全部图标库浏览。</p>
    <p v-if="library" class="library-caption">{{ library.name }} · <a v-if="licenseURL" :href="licenseURL" target="_blank" rel="noopener noreferrer">{{ library.license?.title || '查看许可' }}</a><span v-else>{{ library.license?.title || '请核对图标集许可' }}</span><span v-if="library.palette"> · 保留原色</span></p>
  </div>
</template>

<style src="./icon-library-browser.css"></style>
