<script setup lang="ts">
import { computed, ref } from 'vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { uiFinanceButton, uiFinanceMuted, uiWarningCard } from '@/design-system/uiClasses'
import { currentQueryIdentity } from '@/platform/query'
import { bookmarkCriteria, previewBookmark, readBookmark, writeBookmark } from './filterBookmark'
import type { TransactionListFilters } from './transactionListParams'
import { transactionFilterFields, transactionTypeOptions, type TransactionFilterOptions } from './useTransactionFilterOptions'

const props = defineProps<{ filters: TransactionListFilters; options: TransactionFilterOptions }>()
const emit = defineEmits<{ close: []; restore: [filters: TransactionListFilters] }>()
const owner = currentQueryIdentity()
const raw = ref<string | null>(null)
const error = ref('')
const status = ref('')
const current = computed(() => bookmarkCriteria(props.filters, props.options))
const saved = computed(() => previewBookmark(raw.value, props.options))
try {
  raw.value = readBookmark(owner)
} catch {
  error.value = '无法读取本机书签，请检查浏览器存储权限。'
}

function describe(f: TransactionListFilters) {
  const parts = [transactionTypeOptions.find(item => item.value === f.type)?.label]
  if (f.start_date || f.end_date) parts.push((f.start_date || '不限开始') + ' 至 ' + (f.end_date || '不限结束'))
  for (const { key, label } of transactionFilterFields) {
    if (f[key]) parts.push(label + '：' + props.options.choices[key].find(item => item.value === f[key])?.label)
  }
  if (f.unassigned_member) parts.push('未归属')
  if (f.uncategorized) parts.push('未分类')
  if (f.include_system) parts.push('含系统流水')
  return parts.filter(Boolean).join(' · ')
}

function act(action: 'save' | 'forget' | 'restore') {
  if (error.value) return
  status.value = ''
  try {
    if (action === 'restore') {
      if (!saved.value || readBookmark(owner) !== raw.value) throw Error()
      emit('restore', saved.value)
      return
    }
    if (action === 'save' && !current.value) return
    raw.value = writeBookmark(owner, raw.value, action === 'save' ? current.value! : null, props.options)
    status.value = action === 'save' ? '已保存到本机' : '已忘记书签'
  } catch {
    error.value = '书签已变化或存储不可用，请关闭后重新打开。'
  }
}
</script>

<template>
  <AppDialog title="筛选书签" @close="emit('close')">
    <div class="bookmark">
      <p v-if="error" role="alert" :class="uiWarningCard">{{ error }}</p>
      <template v-else>
        <template v-if="raw !== null">
          <strong>已保存</strong>
          <p>{{ saved ? describe(saved) : options.loading ? '正在核对选项…' : '书签无效或选项不可用' }}</p>
          <div class="bookmark-actions">
            <button type="button" :class="uiFinanceButton" :disabled="!saved" @click="act('restore')">恢复筛选</button>
            <button type="button" :class="uiFinanceButton" @click="act('forget')">忘记书签</button>
          </div>
        </template>
        <strong>本次可保存</strong>
        <p>{{ current ? describe(current) : '请先应用类型、日期或分类等可用条件。' }}</p>
        <p :class="uiFinanceMuted">本机仅存一份，不含关键词、标签和金额。恢复会替换当前筛选。</p>
        <p v-if="status" role="status">{{ status }}</p>
      </template>
    </div>
    <template #footer>
      <button type="button" :class="uiFinanceButton" @click="emit('close')">关闭</button>
      <button v-if="!error" type="button" :class="uiFinanceButton" :disabled="!current" @click="act('save')">{{ raw === null ? '保存筛选' : '覆盖书签' }}</button>
    </template>
  </AppDialog>
</template>

<style scoped>
.bookmark { display: grid; gap: 10px; overflow-wrap: anywhere; }
.bookmark-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
</style>
