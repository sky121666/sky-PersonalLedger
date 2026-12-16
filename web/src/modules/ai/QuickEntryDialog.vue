<script setup lang="ts">
import { watch } from 'vue'
import { useQueryIdentity } from '@/platform/query'
import QuickEntryForm from './QuickEntryForm.vue'

const open = defineModel<boolean>('open', { required: true })
const identity = useQueryIdentity()
watch(identity, () => { open.value = false }, { flush: 'sync' })
</script>

<template>
  <QuickEntryForm v-if="open" @close="open = false" />
</template>
