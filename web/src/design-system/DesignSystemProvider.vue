<script setup lang="ts">
import UApp from '@nuxt/ui/components/App.vue'
import { zh_cn } from '@nuxt/ui/locale'
import { MotionConfig } from 'motion-v'
</script>

<template>
  <MotionConfig reduced-motion="user">
    <UApp :locale="zh_cn" :toaster="null">
      <slot />
    </UApp>
  </MotionConfig>
</template>
