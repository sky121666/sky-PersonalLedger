<script setup lang="ts">
import { defineAsyncComponent } from 'vue'
import Toast from '@/design-system/components/Toast.vue'
import DesignSystemProvider from '@/design-system/DesignSystemProvider.vue'
import { ledgerViewGeneration, restorationDialogOpen } from '@/app/restoration'

const RestoreBackupDialog = defineAsyncComponent(() => import('@/modules/settings').then(module => module.RestoreBackupDialog))
</script>

<template>
  <DesignSystemProvider>
    <router-view :key="ledgerViewGeneration" />
    <Toast />
    <RestoreBackupDialog v-if="restorationDialogOpen" @close="restorationDialogOpen = false" />
  </DesignSystemProvider>
</template>

<style>
#app {
  width: 100%;
  height: 100%;
}
</style>
