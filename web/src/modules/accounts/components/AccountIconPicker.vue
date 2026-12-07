<script setup lang="ts">
import IconPicker from '@/design-system/icons/IconPicker.vue'
defineProps<{ modelValue: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
const defaults = ['mdi:bank', 'mdi:wallet', 'mdi:credit-card', 'simple-icons:alipay', 'simple-icons:wechat', 'ph:bank', 'tabler:wallet', 'twemoji:bank']
</script>
<template><IconPicker :model-value="modelValue" :max-id-length="100" :default-icons="defaults" @update:model-value="emit('update:modelValue', $event)" /></template>
