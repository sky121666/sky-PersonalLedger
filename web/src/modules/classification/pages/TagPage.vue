<script setup lang="ts">
import {
  uiControlBounds,
  uiFinanceIconButton,
  uiStrongText,
  uiBodyBelow,
  uiIconTile,
  uiPlainFieldset,
  uiInsetInput,
  uiHintAfter,
  uiSubtleFormButton,
  uiDangerFormButton
} from '@/design-system/uiClasses'
import { captionClass, deleteIconClass } from '@/design-system/formStyles'
import { retryWithFocus } from '@/design-system/retryFocus'
import AppDialog from '@/design-system/components/AppDialog.vue'
import ColorPicker from '@/design-system/components/ColorPicker.vue'
import FinancePage from '@/design-system/components/FinancePage.vue'
import { computed, nextTick, ref } from 'vue'
import { Edit2, Plus, Tag as TagIcon, Trash2 } from '@lucide/vue'

import { transactionDrilldown } from '@/modules/transactions'
import type { Tag } from '../tagApi'
import DynamicIcon from '@/design-system/icons/DynamicIcon.vue'
import IconPicker from '@/design-system/icons/IconPicker.vue'
import { financeEmojiOptions, financeLibraryIcons } from '@/design-system/icons/financeIconOptions'
import { toast } from '@/composables/useToast'
import { useTags } from '../queries'
import { tagCommands } from '../commands'
import { classificationToneStyle } from '../presentation'

const dialogTrigger = ref<HTMLElement | null>(null)
const dialogFallback = ref<HTMLElement | null>(null)
const contentRegion = ref<HTMLElement | null>(null)
function captureDialogTrigger(event?: Event) {
  if (typeof document === 'undefined') return
  dialogTrigger.value = event?.currentTarget instanceof HTMLElement ? event.currentTarget : document.activeElement as HTMLElement | null
}

const tagsQuery = useTags()
const tags = computed(() => tagsQuery.data.value ?? [])
const hasLoaded = computed(() => tagsQuery.data.value !== undefined)
const loading = computed(() => tagsQuery.isPending.value || tagsQuery.isFetching.value)
const awaitingIdentity = computed(() => tagsQuery.isPending.value && tagsQuery.fetchStatus.value === 'idle')
const submitting = ref(false)
const composing = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)
const nameError = ref('')
const saveError = ref('')
const deleteError = ref('')
const loadError = tagsQuery.isError
const showForm = ref(false)
const editingTag = ref<Tag | null>(null)
const deletingTag = ref<Tag | null>(null)
const form = ref({ name: '', icon: '🏷️', color: '#007AFF' })

const colors = [
  '#007AFF', '#5856D6', '#AF52DE', '#FF2D55', '#FF3B30', '#FF9500',
  '#34C759', '#30B0C7', '#64748B', '#8E8E93',
]

const loadTags = () => tagsQuery.refetch()

function openCreate(event?: Event) {
  captureDialogTrigger(event)
  editingTag.value = null
  nameError.value = ''
  saveError.value = ''
  composing.value = false
  form.value = { name: '', icon: '🏷️', color: '#007AFF' }
  showForm.value = true
}

function openEdit(tag: Tag, event?: Event) {
  captureDialogTrigger(event)
  editingTag.value = tag
  nameError.value = ''
  saveError.value = ''
  composing.value = false
  form.value = {
    name: tag.name,
    icon: tag.icon || '🏷️',
    color: tag.color || '#007AFF',
  }
  showForm.value = true
}

function closeForm() {
  if (submitting.value) return
  showForm.value = false
  editingTag.value = null
}

function guardCompositionSubmit(event: KeyboardEvent) {
  if (event.key === 'Enter' && (composing.value || event.isComposing || event.keyCode === 229)) event.preventDefault()
}

async function saveTag() {
  if (submitting.value || composing.value) return
  const name = form.value.name.trim()
  if (!name) {
    nameError.value = '请输入标签名称'
    await nextTick()
    nameInput.value?.focus()
    return
  }
  nameError.value = ''
  saveError.value = ''
  submitting.value = true
  try {
    const payload = { name, icon: form.value.icon.trim(), color: form.value.color }
    if (editingTag.value) {
      await tagCommands.update(editingTag.value.id, payload)
      toast.success('标签已更新')
    } else {
      await tagCommands.create(payload)
      toast.success('标签已创建')
    }
    showForm.value = false
    editingTag.value = null
  } catch (error: any) {
    saveError.value = error.message || '标签保存失败，请重试'
    toast.error(saveError.value)
  } finally {
    submitting.value = false
  }
}

async function deleteTag() {
  const tag = deletingTag.value
  if (!tag || submitting.value) return
  deleteError.value = ''
  submitting.value = true
  try {
    await tagCommands.delete(tag.id)
    deletingTag.value = null
    toast.success('标签已删除')
  } catch (error: any) {
    deleteError.value = error.message || '标签删除失败，请重试'
    toast.error(deleteError.value)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <FinancePage title="标签管理" :context="hasLoaded ? `${tags.length} 个标签` : '尚未加载'" :icon="TagIcon">
    <template #actions><button ref="dialogFallback" type="button" aria-label="添加标签" :class="uiFinanceIconButton" :disabled="awaitingIdentity" @click="openCreate"><Plus :size="20" /></button></template>

    <div class="space-y-3">
      <div v-if="loadError" role="alert" class="finance-notice is-error p-4 text-sm">
        <p>标签加载失败。</p>
        <p v-if="hasLoaded" class="mt-1">以下为上次成功加载的标签，尚未完成本次更新。</p>
        <button type="button" class="finance-button is-subtle mt-3" aria-label="重新加载标签" :disabled="loading" :aria-busy="loading" @click="retryWithFocus($event, loadTags, () => contentRegion)">{{ loading ? '正在加载标签…' : '重新加载' }}</button>
      </div>
      <section ref="contentRegion" aria-label="标签列表" tabindex="-1" :aria-busy="loading" class="min-w-0 space-y-3 rounded-(--ledger-card-radius) focus-visible:outline-2 focus-visible:outline-(--ledger-focus-ring) focus-visible:outline-offset-4">
      <p v-if="loading && hasLoaded" role="status" class="finance-muted">正在更新标签…</p>
      <div v-if="loading && !hasLoaded" role="status" class="finance-muted py-20 text-center">{{ awaitingIdentity ? '正在确认当前用户，确认后加载标签…' : '正在加载标签...' }}</div>
      <div v-else-if="hasLoaded && !loadError && tags.length === 0" class="finance-card finance-empty">
        <div class="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-(--ledger-action-subtle) text-(--ledger-action)" aria-hidden="true">
          <TagIcon :size="28" />
        </div>
        <h2 :class="uiStrongText">还没有标签</h2>
        <p :class="uiBodyBelow">创建标签后，可在记账时多选使用。</p>
        <button type="button" class="finance-button is-primary mt-5 px-5" @click="openCreate">创建标签</button>
      </div>
      <template v-else-if="tags.length > 0">
        <article
          v-for="tag in tags"
          :key="tag.id"
          class="finance-card grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 p-4 sm:items-center"
        >
        <div class="classification-tone" :class="uiIconTile" :style="classificationToneStyle('tag', tag.id, tag.color)">
          <DynamicIcon :icon="tag.icon || '🏷️'" :size="24" aria-hidden="true" />
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <h2 class="min-w-0 max-w-full font-semibold text-(--ledger-text) [overflow-wrap:anywhere]">{{ tag.name }}</h2>
            <span v-if="tag.is_system" class="shrink-0 rounded-full bg-(--ledger-surface-subtle) px-2 py-0.5 text-xs text-(--ledger-text-secondary)">默认</span>
          </div>
          <RouterLink class="mt-0.5 inline-flex min-h-11 max-w-full items-center gap-1 rounded-lg text-xs text-(--ledger-link) hover:underline [overflow-wrap:anywhere]" :aria-label="`查看标签 ${tag.name} 的明细`" :to="transactionDrilldown({ source: 'tags', tagName: tag.name })"><span>已用于 {{ tag.used_count }} 笔交易</span><span class="shrink-0" aria-hidden="true">›</span></RouterLink>
        </div>
        <div class="flex flex-col gap-1 sm:flex-row">
        <button type="button" :class="uiFinanceIconButton" :aria-label="`编辑标签 ${tag.name}`" @click="openEdit(tag, $event)">
          <Edit2 :size="17" />
        </button>
        <button
          type="button" :class="deleteIconClass"
          :disabled="tag.is_system" :aria-label="`删除标签 ${tag.name}`"
          :title="tag.is_system ? '默认标签不能删除' : undefined"
          @click="captureDialogTrigger($event); deleteError = ''; deletingTag = tag"
        >
          <Trash2 :size="17" />
        </button>
        </div>
        </article>
      </template>
      </section>
    </div>

    <AppDialog v-if="showForm" :title="editingTag ? '编辑标签' : '创建标签'" initial-focus="#tag-name" :busy="submitting" :return-focus="dialogTrigger" :fallback-focus="dialogFallback" sheet @close="(submitting) || (closeForm())">
      <form id="tag-form" novalidate :aria-busy="submitting" @submit.prevent="saveTag" @keydown="guardCompositionSubmit"
        @compositionstart="composing = true" @compositionend="composing = false">
      <fieldset :disabled="submitting" :class="uiPlainFieldset"><div class="space-y-4">
            <label class="block">
              <span :class="captionClass">名称</span>
              <input id="tag-name" ref="nameInput" name="name" aria-label="名称" :style="uiControlBounds" v-model="form.name" maxlength="50" required
                :aria-invalid="!!nameError || undefined" :aria-describedby="nameError ? 'tag-name-error' : undefined"
                :class="uiInsetInput" placeholder="例如：报销" @input="nameError = ''" />
            </label>
            <p v-if="nameError" id="tag-name-error" role="alert" class="finance-form-error">{{ nameError }}</p>
            <div>
              <span :class="captionClass">图标</span>
              <IconPicker v-model="form.icon" context="tag" label="选择标签图标" :color="form.color" :max-id-length="50" :emoji-options="financeEmojiOptions" :default-icons="financeLibraryIcons" />
            </div>
            <ColorPicker v-model="form.color" :colors="colors" label="标签颜色" />

          </div>
      </fieldset>
      <p v-if="saveError" role="alert" class="finance-notice is-error mt-4 p-3 text-sm">{{ saveError }}</p>
      </form>
      <template #footer>
            <button type="button" :class="uiSubtleFormButton" :disabled="submitting" @click="closeForm">取消</button>
            <button type="submit" form="tag-form" class="finance-button is-primary h-12 flex-1 font-semibold" :disabled="submitting" :aria-busy="submitting">
              {{ submitting ? '保存中...' : '保存标签' }}
            </button></template>
    </AppDialog>

    <AppDialog v-if="deletingTag" :title="`删除「${deletingTag.name}」？`" :busy="submitting" :return-focus="dialogTrigger" :fallback-focus="dialogFallback" sheet @close="(submitting) || (deletingTag = null)">
      <fieldset :disabled="submitting" :class="uiPlainFieldset"><p :class="uiHintAfter">历史交易中的文字标签会保留。</p>
      </fieldset>
      <p v-if="deleteError" role="alert" class="finance-notice is-error mt-4 p-3 text-sm">{{ deleteError }}</p>
      <template #footer><button type="button" :class="uiSubtleFormButton" @click="deletingTag = null" :disabled="submitting">取消</button>
            <button type="button" :class="uiDangerFormButton" :disabled="submitting" :aria-busy="submitting" @click="deleteTag">{{ submitting ? '删除中…' : '删除' }}</button></template>
    </AppDialog>
  </FinancePage>
</template>

<style src="../presentation.css"></style>
