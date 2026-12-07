<script setup lang="ts">
import { useAttrs } from 'vue'
import { RouterLink, useRouter, type RouteLocationRaw } from 'vue-router'
import { hasActiveContinuity, runContinuity, setContinuityName } from '@/design-system/continuity'

defineOptions({ inheritAttrs: false })

const attrs = useAttrs()
const router = useRouter()
const props = defineProps<{
  to: RouteLocationRaw
  continuityName?: string
}>()

async function follow(event: MouseEvent) {
  const target = typeof attrs.target === 'string' ? attrs.target.trim().toLowerCase() : ''
  const hasDownload = attrs.download !== undefined && attrs.download !== false
  if (
    event.defaultPrevented
    || event.button !== 0
    || event.metaKey
    || event.ctrlKey
    || event.shiftKey
    || event.altKey
    || (target && target !== '_self')
    || hasDownload
  ) return
  event.preventDefault()
  const element = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  const applied = Boolean(element && props.continuityName && !hasActiveContinuity())
  if (applied && element) {
    setContinuityName(element, props.continuityName)
  }
  try {
    await runContinuity(async () => {
      await router.push(props.to)
    })
  } finally {
    if (applied && element) {
      setContinuityName(element, undefined)
    }
  }
}
</script>

<template>
  <RouterLink v-slot="{ href }" :to="props.to" custom>
    <a
      v-bind="$attrs"
      :href="href"
      @click="follow"
    >
      <slot />
    </a>
  </RouterLink>
</template>
