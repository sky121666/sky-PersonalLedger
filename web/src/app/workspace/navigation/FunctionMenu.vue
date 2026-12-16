<script setup lang="ts">
import { uiWorkspaceIconButton } from '@/design-system/uiClasses'
import { onMounted, ref } from 'vue'
import { X, Moon, Sun } from '@lucide/vue'
import { useRouter } from 'vue-router'
import { getNavigationGroups, type NavigationId } from './catalog'
import { navigationIcons } from './icons'

const props = defineProps<{ activeId: NavigationId | null; canCustomize: boolean; mobile: boolean; dark: boolean; themeBusy: boolean }>()
const emit = defineEmits<{ navigate: [id: NavigationId]; customize: []; close: []; theme: [] }>()
const router = useRouter()
const panel = ref<HTMLElement | null>(null)
const groups = getNavigationGroups()
onMounted(() => panel.value?.querySelector('a')?.focus())
function handleLink(event: MouseEvent, id: NavigationId) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  emit('navigate', id)
}
</script>

<template>
  <div class="workspace-function-layer">
    <div class="workspace-function-backdrop" aria-hidden="true" @click="emit('close')"></div>
    <section id="workspace-functions" ref="panel" role="region" aria-label="更多功能" class="workspace-functions workspace-glass">
      <div class="workspace-functions-heading">
        <h2>所有功能</h2>
        <button class="workspace-order-toggle" type="button" :disabled="!props.canCustomize" aria-label="常用导航" @click="emit('customize')">常用导航</button>
        <button v-if="mobile" type="button" :class="uiWorkspaceIconButton" :disabled="themeBusy" :aria-busy="themeBusy"
          :aria-label="dark ? '切换到浅色模式' : '切换到深色模式'" @click="emit('theme')">
          <component :is="dark ? Sun : Moon" :size="19" aria-hidden="true" />
        </button>
        <button type="button" :class="uiWorkspaceIconButton" aria-label="关闭更多导航" @click="emit('close')"><X :size="19" aria-hidden="true" /></button>
      </div>
      <div class="workspace-function-scroll">
        <section v-for="group in groups" :key="group.label" :aria-label="group.label" class="workspace-function-group">
          <h3 class="workspace-function-group-title">{{ group.label }}</h3>
          <div class="workspace-function-list">
            <div v-for="item in group.items" :key="item.id" class="workspace-function-row">
              <a :href="router.resolve(item.path!).href" :aria-label="item.label" class="workspace-function-link" :aria-current="activeId === item.id ? 'page' : undefined" @click="handleLink($event, item.id)">
                <span class="workspace-function-icon"><component :is="navigationIcons[item.id]" :size="19" aria-hidden="true" /></span><span>{{ item.label }}</span>
              </a>
            </div>
          </div>
        </section>
      </div>
      <p v-if="!canCustomize" class="workspace-preference-note">导航暂不可编辑，请重试加载偏好。</p>
    </section>
  </div>
</template>
