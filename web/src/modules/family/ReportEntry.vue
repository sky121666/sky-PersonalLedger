<script setup lang="ts">
import { defineAsyncComponent, ref, watch } from 'vue'
import { ChartPie, Share2 } from '@lucide/vue'
import { reportOrigin, type ReportTarget } from './reportAccess'
import { useQueryIdentity } from '@/platform/query'

const props = defineProps<{ target?: ReportTarget }>()
const ReportDialog = defineAsyncComponent(() => import('./ReportDialog.vue'))
const identity = useQueryIdentity()
const open = ref(false)
const trigger = ref<HTMLButtonElement>()
watch([identity, () => props.target?.id, () => props.target?.month, () => props.target?.name],
  () => { open.value = false }, { flush: 'sync' })
</script>

<template>
  <button v-if="reportOrigin()" ref="trigger" type="button" class="finance-button is-subtle min-h-11"
    aria-haspopup="dialog" :aria-label="target ? '分享月报 ' + target.name : undefined" @click="open = true">
    <Share2 v-if="target" aria-hidden="true" :size="16" />
    <ChartPie v-else aria-hidden="true" :size="16" />
    {{ target ? '分享月报' : '查看成员月报' }}
  </button>
  <ReportDialog v-if="open" :target="target" :trigger="trigger" @close="open = false" />
</template>
