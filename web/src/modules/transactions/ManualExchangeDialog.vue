<script setup lang="ts">
import { computed, ref } from 'vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import { inputSolidClass, buttonSecondaryClass } from '@/design-system/formStyles'
import { currencies, manualExchange } from './manualExchange'

const props = defineProps<{ remark: string }>()
const emit = defineEmits<{ close: []; apply: [value: { amount: string; remark: string }] }>()
const currency = ref('USD')
const foreign = ref('')
const rate = ref('')
const rateInput = ref<HTMLInputElement | null>(null)
function enter(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  if (event.repeat) return
  if (event.target === rateInput.value) apply()
  else rateInput.value?.focus()
}
const result = computed(() => manualExchange(currency.value, foreign.value, rate.value, props.remark))
function apply() {
  const value = result.value
  if (value.amount) emit('apply', value)
}
</script>

<template>
  <AppDialog title="外币折算" initial-focus="#exchange-foreign" sheet @close="emit('close')">
    <div data-fit-visual-viewport class="space-y-3">
      <p class="text-sm text-secondary">本位币为人民币（CNY），请手动输入汇率。</p>
      <label class="block">原币
        <select v-model="currency" :class="inputSolidClass">
          <option v-for="code in currencies" :key="code">{{ code }}</option>
        </select>
      </label>
      <label class="block">原币金额
        <input id="exchange-foreign" v-model="foreign" enterkeyhint="next" @keydown.enter="enter" inputmode="decimal" autocomplete="off" :class="inputSolidClass" />
      </label>
      <label class="block">汇率（1 {{ currency }} 兑人民币元）
        <input ref="rateInput" v-model="rate" enterkeyhint="done" inputmode="decimal" autocomplete="off" :class="inputSolidClass" @keydown.enter="enter" />
      </label>
      <p aria-live="polite" class="break-words font-nums">
        {{ result.amount ? '人民币 ¥' + result.amount : foreign && rate ? result.error : '折算信息将写入备注' }}
      </p>
    </div>
    <template #footer>
      <button type="button" :class="buttonSecondaryClass" @click="emit('close')">取消</button>
      <button type="button" class="finance-button is-primary flex-1" :disabled="!result.amount" @click="apply">填入人民币</button>
    </template>
  </AppDialog>
</template>
