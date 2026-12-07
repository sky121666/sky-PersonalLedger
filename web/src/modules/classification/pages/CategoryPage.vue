<script setup lang="ts">
import {
  uiControlBounds,
  uiFinanceIconButton,
  uiGlassTabs,
  uiPlainSegment,
  uiCardHeading,
  uiMutedIconButton,
  uiEmptySymbol,
  uiPrimaryButton,
  uiPlainFieldset,
  uiRowGap3,
  uiInsetInput,
  uiIconTile
} from '@/design-system/uiClasses'
import { retryWithFocus } from '@/design-system/retryFocus'
import { buttonOutlineClass, deleteIconClass, buttonDangerClass, captionClass } from '@/design-system/formStyles'
import AppDialog from '@/design-system/components/AppDialog.vue'
import ColorPicker from '@/design-system/components/ColorPicker.vue'
import FinancePage from '@/design-system/components/FinancePage.vue'
import { computed, nextTick, ref, watch } from 'vue'
import { Plus, Trash2, Edit2, Shapes } from '@lucide/vue'
import type { Category } from '../categoryApi'
import { toast } from '@/composables/useToast'
import DynamicIcon from '@/design-system/icons/DynamicIcon.vue'
import IconPicker from '@/design-system/icons/IconPicker.vue'
import { financeEmojiOptions, financeLibraryIcons } from '@/design-system/icons/financeIconOptions'

import { useCategories } from '../queries'
import { categoryCommands } from '../commands'
import { CATEGORY_COLORS } from '../metadata'
import { classificationToneStyle } from '../presentation'

const dialogTrigger = ref<HTMLElement | null>(null)
const dialogFallback = ref<HTMLElement | null>(null)
const contentRegion = ref<HTMLElement | null>(null)
function captureDialogTrigger(event?: Event) {
  if (typeof document === 'undefined') return
  dialogTrigger.value = event?.currentTarget instanceof HTMLElement ? event.currentTarget : document.activeElement as HTMLElement | null
}

const activeTab = ref<'expense' | 'income'>('expense')
const categoriesQuery = useCategories(activeTab)
const categories = computed(() => categoriesQuery.data.value ?? [])
const hasLoaded = computed(() => categoriesQuery.data.value !== undefined)
const loading = computed(() => categoriesQuery.isPending.value || categoriesQuery.isFetching.value)
const awaitingIdentity = computed(() => categoriesQuery.isPending.value && categoriesQuery.fetchStatus.value === 'idle')
const loadFailed = categoriesQuery.isError
watch(loadFailed, failed => { if (failed) toast.error('加载分类失败') })

// Dialog state
const showDialog = ref(false)
const saving = ref(false)
const composing = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)
const nameError = ref('')
const saveError = ref('')
const editingCategory = ref<Category | null>(null)
const form = ref({
  name: '',
  icon: '🍽️',
  color: CATEGORY_COLORS[0]
})

// Delete confirm
const showDeleteModal = ref(false)
const deletingId = ref<string | null>(null)
const deleting = ref(false)
const deleteError = ref('')

const loadCategories = () => categoriesQuery.refetch()

function openCreate(event?: Event) {
  captureDialogTrigger(event)
  editingCategory.value = null
  nameError.value = ''
  saveError.value = ''
  composing.value = false
  form.value = {
    name: '',
    icon: activeTab.value === 'expense' ? '🍽️' : '💰',
    color: CATEGORY_COLORS[Math.floor(Math.random() * CATEGORY_COLORS.length)]
  }
  showDialog.value = true
}

function openEdit(cat: Category, event?: Event) {
  captureDialogTrigger(event)
  editingCategory.value = cat
  nameError.value = ''
  saveError.value = ''
  composing.value = false
  form.value = {
    name: cat.name,
    icon: cat.icon || '💳',
    color: cat.color || CATEGORY_COLORS[0]
  }
  showDialog.value = true
}

function closeDialog() {
  showDialog.value = false
  editingCategory.value = null
}

function guardCompositionSubmit(event: KeyboardEvent) {
  if (event.key === 'Enter' && (composing.value || event.isComposing || event.keyCode === 229)) event.preventDefault()
}

async function submitForm() {
  if (saving.value || composing.value) return
  const name = form.value.name.trim()
  if (!name) {
    nameError.value = '请输入分类名称'
    await nextTick()
    nameInput.value?.focus()
    return
  }

  nameError.value = ''
  saveError.value = ''
  saving.value = true
  try {
    if (editingCategory.value) {
      await categoryCommands.update(editingCategory.value.id, {
        name,
        icon: form.value.icon,
        color: form.value.color
      })
      toast.success('更新成功')
    } else {
      await categoryCommands.create({
        name,
        type: activeTab.value,
        icon: form.value.icon,
        color: form.value.color
      })
      toast.success('创建成功')
    }
    closeDialog()
  } catch (e: any) {
    saveError.value = e.message || '保存失败，请重试'
    toast.error(saveError.value)
  } finally {
    saving.value = false
  }
}

function confirmDelete(id: string, event?: Event) {
  captureDialogTrigger(event)
  deletingId.value = id
  deleteError.value = ''
  showDeleteModal.value = true
}

async function handleDelete() {
  if (!deletingId.value || deleting.value) return
  deleteError.value = ''
  deleting.value = true
  try {
    const result = await categoryCommands.delete(deletingId.value)
    showDeleteModal.value = false
    deletingId.value = null
    // The running backend may still use the older empty success response.
    toast.success(result?.action === 'disabled'
      ? '分类已停用，历史记录保留原分类'
      : result?.action === 'deleted' ? '删除成功' : '分类已移出可选列表')
  } catch (e: any) {
    deleteError.value = e.message || '删除失败，请重试'
    toast.error(deleteError.value)
  } finally {
    deleting.value = false
  }
}

</script>

<template>
  <FinancePage title="分类管理" :context="hasLoaded ? `${categories.length} 个分类` : '尚未加载'" :icon="Shapes" tone="purple">
    <template #actions><button ref="dialogFallback" type="button" aria-label="添加分类" :class="uiFinanceIconButton" :disabled="awaitingIdentity" @click="openCreate"><Plus :size="20" /></button></template>

    <div class="space-y-6">
      <!-- Tabs -->
      <div :class="uiGlassTabs" role="group" aria-label="分类收支类型">
        <button
          type="button" :aria-pressed="activeTab === 'expense'"
          :class="[uiPlainSegment, activeTab === 'expense' ? 'bg-(--ledger-surface) text-(--ledger-text) shadow-(--ledger-shadow-card)' : 'text-(--ledger-text-secondary) hover:bg-(--ledger-surface-raised) hover:text-(--ledger-text)']"
          @click="activeTab = 'expense'"
        >
          支出
        </button>
        <button
          type="button" :aria-pressed="activeTab === 'income'"
          :class="[uiPlainSegment, activeTab === 'income' ? 'bg-(--ledger-surface) text-(--ledger-text) shadow-(--ledger-shadow-card)' : 'text-(--ledger-text-secondary) hover:bg-(--ledger-surface-raised) hover:text-(--ledger-text)']"
          @click="activeTab = 'income'"
        >
          收入
        </button>
      </div>

      <div v-if="loadFailed" role="alert" class="finance-notice is-error p-4 text-sm">
        <p>分类加载失败。</p>
        <p v-if="hasLoaded" class="mt-1">以下为上次成功加载的分类，尚未完成本次更新。</p>
        <button type="button" class="finance-button is-subtle mt-3" aria-label="重新加载分类" :disabled="loading" :aria-busy="loading" @click="retryWithFocus($event, loadCategories, () => contentRegion)">{{ loading ? '正在加载分类…' : '重试' }}</button>
      </div>
      <section ref="contentRegion" aria-label="分类列表" tabindex="-1" :aria-busy="loading" class="min-w-0 rounded-(--ledger-card-radius) focus-visible:outline-2 focus-visible:outline-(--ledger-focus-ring) focus-visible:outline-offset-4">
      <!-- Category Grid -->
      <p v-if="loading && hasLoaded" role="status" class="finance-muted mb-3">正在更新分类…</p>
      <div v-if="loading && !hasLoaded" role="status" class="finance-muted py-20 text-center">{{ awaitingIdentity ? '正在确认当前用户，确认后加载分类…' : '加载中...' }}</div>
      
      <div v-else-if="categories.length > 0" class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
        <article
          v-for="cat in categories" 
          :key="cat.id"
          class="finance-card min-w-0 p-4"
        >
          <div :class="uiCardHeading" class="flex-wrap gap-2">
            <div 
              class="classification-tone" :class="uiIconTile"
              :style="classificationToneStyle('category', cat.id, cat.color)"
            >
              <DynamicIcon :icon="cat.icon || '💳'" :size="24" aria-hidden="true" />
            </div>
            <div v-if="!cat.is_system" class="flex flex-wrap justify-end gap-0.5">
              <button 
                type="button"
                :aria-label="`编辑分类 ${cat.name}`"
                :class="uiMutedIconButton"
                @click="openEdit(cat, $event)"
              >
                <Edit2 :size="14" />
              </button>
              <button 
                type="button"
                :aria-label="`删除分类 ${cat.name}`"
                :class="deleteIconClass"
                @click="confirmDelete(cat.id, $event)"
              >
                <Trash2 :size="14" />
              </button>
            </div>
          </div>
          <h2 class="min-w-0 font-semibold text-(--ledger-text) text-sm [overflow-wrap:anywhere]">{{ cat.name }}</h2>
          <div v-if="cat.is_system" class="finance-muted mt-0.5">系统预设</div>
        </article>
      </div>

      <div v-else-if="hasLoaded && !loadFailed" class="finance-card finance-empty">
        <div :class="uiEmptySymbol" aria-hidden="true">
          {{ activeTab === 'expense' ? '📦' : '💰' }}
        </div>
        <h2 class="mb-6">暂无{{ activeTab === 'expense' ? '支出' : '收入' }}分类</h2>
        <button
          type="button"
          :class="uiPrimaryButton"
          @click="openCreate"
        >
          添加分类
        </button>
      </div>
      </section>
    </div>

    <!-- Category Dialog -->
    <AppDialog v-if="showDialog" :title="editingCategory ? '编辑分类' : '添加分类'" initial-focus="#category-name" :busy="saving" :return-focus="dialogTrigger" :fallback-focus="dialogFallback" sheet @close="(saving) || (closeDialog())">
      <form id="category-form" novalidate :aria-busy="saving" @submit.prevent="submitForm" @keydown="guardCompositionSubmit"
        @compositionstart="composing = true" @compositionend="composing = false">
      <fieldset :disabled="saving" :class="uiPlainFieldset"><div class="space-y-5">
            <!-- Icon & Name -->
            <div>
              <label for="category-name" :class="captionClass">分类名称</label>
              <div :class="uiRowGap3">
                <IconPicker v-model="form.icon" context="category" compact label="选择分类图标" :color="form.color" :max-id-length="50" :emoji-options="financeEmojiOptions" :default-icons="financeLibraryIcons" />
                <input id="category-name" ref="nameInput" name="name" :style="uiControlBounds"
                  v-model="form.name"
                  type="text"
                  required
                  placeholder="例如：餐饮、交通"
                  aria-label="分类名称"
                  :aria-invalid="!!nameError || undefined" :aria-describedby="nameError ? 'category-name-error' : undefined"
                  class="min-w-0 flex-1" :class="uiInsetInput"
                  @input="nameError = ''"
                />
              </div>
              <p v-if="nameError" id="category-name-error" role="alert" class="finance-form-error">{{ nameError }}</p>
            </div>

            <!-- Color Selection -->
            <ColorPicker v-model="form.color" :colors="CATEGORY_COLORS" label="分类颜色" />


          </div>
      </fieldset>
      <p v-if="saveError" role="alert" class="finance-notice is-error mt-4 p-3 text-sm">{{ saveError }}</p>
      </form>
      <template #footer>
            <button type="button" :class="buttonOutlineClass" :disabled="saving" @click="closeDialog">取消</button>
            <button
              type="submit" form="category-form"
              class="finance-button is-primary flex-1 h-12 font-semibold"
             :disabled="saving" :aria-busy="saving">
              {{ saving ? '保存中...' : '保存' }}
            </button></template>
    </AppDialog>

    <!-- Delete Confirm Modal -->
    <AppDialog v-if="showDeleteModal" title="删除或停用分类" :busy="deleting" :return-focus="dialogTrigger" :fallback-focus="dialogFallback" sheet @close="(deleting) || (showDeleteModal = false)">
      <fieldset :disabled="deleting" :class="uiPlainFieldset"><div class="finance-muted space-y-3 mb-6">
        <p>未被使用的自建分类将删除；已被交易、模板或预算等引用的分类将停用，包括已删除记录中的引用。</p>
        <p>停用后，新记账不能再选择该分类。历史交易保留原分类名称、金额和归属，不会变成「未分类」，也不会重算历史。</p>
        <p>引用该分类的模板将无法继续用于新记账，需要改用有效分类。</p>
      </div>
      </fieldset>
      <p v-if="deleteError" role="alert" class="finance-notice is-error mb-4 p-3 text-sm">{{ deleteError }}</p>
      <template #footer><button
              type="button"
              :class="buttonOutlineClass"
              @click="showDeleteModal = false"
             :disabled="deleting">
              取消
            </button>
            <button
              type="button"
              :class="buttonDangerClass"
              @click="handleDelete"
             :disabled="deleting" :aria-busy="deleting">
              {{ deleting ? '处理中…' : '确认' }}
            </button></template>
    </AppDialog>
  </FinancePage>
</template>

<style src="../presentation.css"></style>
