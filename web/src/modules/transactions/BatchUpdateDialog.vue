<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { uiFinanceButton, uiFinanceMuted, uiWarningCard } from '@/design-system/uiClasses'
import { currentQueryIdentity } from '@/platform/query'
import { toast } from '@/composables/useToast'
import type { TransactionDetail } from './api'
import { useTransactionOptions } from './useTransactionOptions'
import { originalTags, willChange, readBatch, updateBatch, type BatchChange } from './batchUpdate'

const props = defineProps<{ ids: string[] }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const owner = currentQueryIdentity()
const abort = new AbortController()
onBeforeUnmount(() => abort.abort())
const rows = shallowRef<TransactionDetail[]>([])
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const field = ref<'category_id' | 'account_id' | 'tags'>('category_id')
const target = ref('')
const tags = ref<string[]>([])
const { data, load, isFetching } = useTransactionOptions(true)
const clear = ref(false)
const mixed = computed(() => rows.value.some(row => row.type !== rows.value[0]?.type))
const choices = computed(() => field.value === 'category_id'
  ? data.value.categories.filter(item => item.type === rows.value[0]?.type)
  : data.value.accounts.filter(item => !item.is_archived && item.debt_tracking_mode !== 'managed'))
const review = shallowRef<{ change: BatchChange; label: string }>()
const affected = computed(() => {
  const change = review.value?.change
  return change ? rows.value.filter(row => willChange(row, change)).length : 0
})
const draft = computed(() => {
  if (field.value === 'tags') {
    const names = clear.value ? [] : tags.value.filter(name => data.value.tags.some(tag => tag.name === name))
    if (!clear.value && (!names.length || names.length !== tags.value.length)) return
    return { change: { tags: names }, label: clear.value ? '清空所有原标签' : '全部原标签替换为「' + names.join('、') + '」' }
  }
  const option = choices.value.find(item => item.id === target.value)
  if (!option || !target.value || (mixed.value && field.value === 'category_id')) return
  return field.value === 'category_id'
    ? { change: { category_id: option.id }, label: '分类改为「' + option.name + '」' }
    : { change: { account_id: option.id }, label: '账户改为「' + option.name + '」，相应账户余额将重新计算' }
})
async function refresh() {
  if (saving.value || loading.value) return
  loading.value = true
  review.value = undefined
  rows.value = []
  error.value = ''
  try {
    rows.value = await readBatch(owner, props.ids, abort.signal)
    if (mixed.value && field.value === 'category_id') {
      target.value = ''
      field.value = 'account_id'
    }
  } catch (e) {
    error.value = (e as Error).message || '读取失败，请重新核对。'
  } finally {
    loading.value = false
  }
}
void refresh()
async function submit() {
  if (saving.value || !review.value || error.value) return
  saving.value = true
  try {
    const updated = await updateBatch(owner, rows.value, review.value.change)
    if (abort.signal.aborted) return
    toast.success('已修改 ' + updated + ' 笔')
    emit('saved')
  } catch (e) {
    const failure = e as Error & { status?: number; code?: number }
    error.value = failure.status === 409 || failure.code === 40914
      ? '交易已变化，整批未修改。已保留选择，请刷新后重新核对。'
      : '未能确认修改结果，已保留选择。请刷新核对后再操作。'
    review.value = undefined
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <AppDialog :title="review ? '确认修改' : '批量修改'" :busy="saving" @close="emit('close')">
    <div class="batch-form">
      <p v-if="loading" role="status">正在读取 {{ ids.length }} 笔交易…</p>
      <p v-else-if="error" :class="uiWarningCard" role="alert">{{ error }}</p>
      <template v-else>
        <strong aria-live="polite">已选 {{ rows.length }} 笔 · {{ review ? '预计修改 ' + affected + ' 笔' : '每次修改一项' }}</strong>
        <template v-if="!review">
          <label>修改内容
            <select v-model="field" @change="target = ''">
              <option value="category_id" :disabled="mixed">分类</option>
              <option value="account_id">账户</option>
              <option value="tags">替换标签</option>
            </select>
          </label>
          <p v-if="mixed" :class="uiFinanceMuted">收入和支出请分开修改分类。</p>
          <template v-if="field === 'tags'">
            <p>将替换全部原标签</p>
            <div class="batch-tags">
              <label v-for="tag in data.tags" :key="tag.id" class="batch-clear"><input v-model="tags" type="checkbox" :value="tag.name" :disabled="clear" />{{ tag.name }}</label>
              <span v-if="!data.tags.length">{{ isFetching ? '加载中…' : '暂无可用标签' }}</span>
            </div>
            <label class="batch-clear"><input v-model="clear" type="checkbox" @change="tags = []" />清空所有原标签</label>
          </template>
          <template v-else>
            <label>{{ field === 'category_id' ? '新分类' : '新账户' }}
              <select v-model="target">
                <option value="" disabled>{{ isFetching ? '加载中…' : choices.length ? '请选择' : '暂无可用选项' }}</option>
                <option v-for="option in choices" :key="option.id" :value="option.id">{{ option.name }}</option>
              </select>
            </label>
          </template>
          <button v-if="Object.keys(data.failures).length" :class="uiFinanceButton" @click="load(true)">重新加载选项</button>
        </template>
        <p v-else role="status">{{ review.label }}</p>
        <ul v-if="review">
          <li v-for="row in rows" :key="row.id">
            {{ row.transaction_date.slice(0, 10) }} · {{ row.type === 'income' ? '收入' : '支出' }} {{ row.amount.toFixed(2) }}
            <br />{{ row.category?.name || '未分类' }} · {{ row.account?.name || row.account_id }} {{ row.remark }}
            <div v-if="field === 'tags'">原标签 {{ originalTags(row).join('、') || '无' }}</div>
          </li>
        </ul>
      </template>
    </div>
    <template #footer>
      <button :class="uiFinanceButton" :disabled="saving" @click="review ? review = undefined : emit('close')">{{ review ? '返回' : '取消' }}</button>
      <button v-if="error" :class="uiFinanceButton" @click="refresh">刷新并重新核对</button>
      <button v-else-if="review" :class="uiFinanceButton" :disabled="saving" @click="submit">{{ saving ? '修改中…' : '确认修改' }}</button>
      <button v-else :class="uiFinanceButton" :disabled="loading || !draft" @click="review = draft">核对修改</button>
    </template>
  </AppDialog>
</template>
<style scoped>
.batch-form, .batch-form label { display: grid; grid-template-columns: minmax(0,1fr); gap: 12px; overflow-wrap: anywhere; }
.batch-tags { display: flex; flex-wrap: wrap; gap: 4px 16px; }
.batch-form select { width: 100%; min-width: 0; min-height: 44px; padding: 8px; border-radius: 10px; color: var(--fp-ink); background: var(--fp-soft); }
.batch-form .batch-clear { display: flex; align-items: center; min-height: 44px; }
.batch-form li { padding: 8px 0; border-top: 1px solid var(--fp-line); }
</style>
