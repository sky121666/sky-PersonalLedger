<script setup lang="ts">
import { ref } from 'vue'
import { attentionKey, type InventoryAttention } from './attention'
import { useInventoryCommands } from './commands'

defineProps<{ rows: InventoryAttention[]; disabled?: boolean }>()
const emit = defineEmits<{ snooze: [row: InventoryAttention] }>()
const commands = useInventoryCommands()
const saving = ref(false)
const error = ref('')
async function change({ item, batch }: InventoryAttention, action: 'finish' | 'buy') {
  if (saving.value) return
  saving.value = true
  error.value = ''
  try {
    if (action === 'buy') await commands.setRestock(item, true)
    else if (batch) await commands.finishBatch(item, batch)
  } catch (e) { error.value = e instanceof Error ? e.message : '更新失败，请重试' }
  finally { saving.value = false }
}
</script>
<template>
  <div class="attention-list">
    <p v-if="error" role="alert">{{ error }}</p>
    <div v-for="row in rows.slice(0,3)" :key="attentionKey(row)" class="attention-row">
      <div><strong>{{ row.item.name }} {{ row.item.spec }}</strong> · {{ row.label }}
        <small v-if="row.batch">{{ row.batch.location }} {{ row.batch.expires_on }}</small>
      </div>
      <div class="attention-actions" @click.stop>
        <button v-if="row.batch" type="button" :disabled="saving || disabled" @click="change(row,'finish')">标记用完</button>
        <button v-if="!row.item.need_restock" type="button" :disabled="saving || disabled" @click="change(row,'buy')">加入待买</button>
        <button type="button" :disabled="saving || disabled" @click="emit('snooze',row)">稍后提醒</button>
      </div>
    </div>
  </div>
</template>
<style scoped>
.attention-list { min-width:0; width:100%; font-size:13px; overflow-wrap:anywhere }
.attention-row,.attention-actions { display:flex; flex-wrap:wrap; align-items:center; gap:4px }
.attention-row { justify-content:space-between; padding:4px 0 }
.attention-row + .attention-row { border-top:1px solid var(--fp-line, currentColor) }
small { display:block; opacity:.75 }
.attention-actions { position:relative; z-index:2 }
button { min-height:44px; padding:0 5px; color:var(--fp-blue, #2563eb); font-weight:550 }
button:disabled { opacity:.55 }
</style>
