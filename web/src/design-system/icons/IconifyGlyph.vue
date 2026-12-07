<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Image } from '@lucide/vue'
import { getCollections, validIcon } from './iconLibrary'
import { loadIconImage } from './iconImages'

const props = withDefaults(defineProps<{ icon: string; size?: number; lazy?: boolean; retry?: number }>(), { size: 20 })
const emit = defineEmits<{ state: [value: 'loading' | 'ready' | 'failed'] }>()
const url = ref('')
const loadFailed = ref(false)
const loadedURL = ref(''), failedURL = ref(''), palette = ref(false)
const loaded = computed(() => !!url.value && loadedURL.value === url.value)
const failed = computed(() => loadFailed.value || (!!url.value && failedURL.value === url.value))
watch([() => props.icon, () => props.retry], async ([id], _, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  url.value = ''; loadedURL.value = ''; failedURL.value = ''; loadFailed.value = false; palette.value = false
  if (!validIcon(id)) { loadFailed.value = true; return }
  void getCollections().then(collections => {
    if (active) palette.value = collections[id.split(':')[0]!]?.palette === true
  }).catch(() => { /* Missing metadata does not discard a successfully loaded image. */ })
  try { const result = await loadIconImage(id); if (active) url.value = result }
  catch { if (active) loadFailed.value = true }
}, { immediate: true })
watch([loaded, failed], () => emit('state', failed.value ? 'failed' : loaded.value ? 'ready' : 'loading'), { immediate: true })
function onImage(event: Event, success: boolean) {
  const src = (event.currentTarget as HTMLImageElement).getAttribute('src') || ''
  if (success) loadedURL.value = src
  else failedURL.value = src
}
</script>

<template>
  <span class="iconify-glyph" :style="{ width: `${size}px`, height: `${size}px` }" aria-hidden="true"
    :data-icon="icon" :data-state="failed ? 'failed' : loaded ? 'ready' : 'loading'" :data-palette="palette">
    <img v-if="url && !failed" :key="url" :src="url" alt="" :loading="lazy ? 'lazy' : 'eager'" crossorigin="anonymous" referrerpolicy="no-referrer"
      :style="{ opacity: loaded && palette ? 1 : 0 }" @load="onImage($event, true)" @error="onImage($event, false)" />
    <span v-if="loaded && !failed && !palette" class="iconify-mask" :style="{ maskImage: `url('${url}')`, WebkitMaskImage: `url('${url}')` }"></span>
    <slot v-if="failed || !loaded"><Image :size="size" /></slot>
  </span>
</template>

<style scoped>
.iconify-glyph { position:relative; display:inline-flex; align-items:center; justify-content:center; flex:none; vertical-align:middle; color:inherit; }
.iconify-glyph>img,.iconify-mask { position:absolute; inset:0; width:100%; height:100%; object-fit:contain; }
.iconify-mask { background:currentColor; mask-repeat:no-repeat; -webkit-mask-repeat:no-repeat; mask-position:center; -webkit-mask-position:center; mask-size:contain; -webkit-mask-size:contain; }
</style>
