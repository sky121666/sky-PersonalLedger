<script setup lang="ts">
import { computed, ref } from 'vue'
import { Palette, RotateCcw } from '@lucide/vue'
import { colorRoles, defaultPalette, type ColorRole, type CustomPalette } from '@/design-system/themes/customPalette'

const props = defineProps<{ palette?: CustomPalette; disabled: boolean }>()
const emit = defineEmits<{ change: [value: CustomPalette]; invalid: [value: boolean] }>()
const labels = { primary: '主色', card: '收支卡', income: '收入', expense: '支出' }
const palette = computed(() => props.palette ?? defaultPalette)
// 临时的不完整输入留在编辑器里，预览仍使用上一次有效色。
const pending = ref<Partial<Record<ColorRole, string>>>({})
function update(next: CustomPalette) {
  pending.value = {}
  emit('invalid', false)
  emit('change', next)
}
function edit(key: ColorRole, event: Event) {
  const text = (event.target as HTMLInputElement).value
  const match = /^#?([a-f0-9]{6})$/i.exec(text.trim())
  if (match) {
    delete pending.value[key]
    emit('change', { ...palette.value, [key]: '#' + match[1]!.toLowerCase() })
  } else pending.value[key] = text
  emit('invalid', Object.keys(pending.value).length > 0)
}
</script>

<template>
  <section class="palette-editor" aria-label="自定义配色">
    <button type="button" class="palette-switch" role="switch" :aria-checked="palette.enabled"
      :disabled="disabled" @click="update({ ...palette, enabled: !palette.enabled })">
      <Palette :size="17" aria-hidden="true" />自定义配色<span aria-hidden="true"></span>
    </button>
    <template v-if="palette.enabled">
      <div class="palette-grid">
        <div v-for="key in colorRoles" :key="key" class="palette-item" :class="{ invalid: pending[key] !== undefined }">
          <label class="palette-chip">
            <span :style="{ backgroundColor: palette[key] }" aria-hidden="true"></span>
            <input type="color" :aria-label="labels[key] + '取色'" :value="palette[key]" :disabled="disabled" @input="edit(key, $event)" />
          </label>
          <label class="palette-field">{{ labels[key] }}
            <input type="text" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="#RRGGBB"
              :aria-label="labels[key] + ' HEX'" :aria-invalid="pending[key] !== undefined"
              :aria-describedby="pending[key] !== undefined ? 'palette-error' : undefined"
              :value="pending[key] ?? palette[key]" :disabled="disabled" @input="edit(key, $event)" />
          </label>
        </div>
      </div>
      <div class="palette-tools">
        <span v-if="Object.keys(pending).length" id="palette-error" role="alert">请输入六位色值，如 #395B93</span>
        <span v-else-if="palette.income === palette.expense" role="status">收支同色，曲线可能难以区分</span>
        <span v-else>自动适配明暗和对比度</span>
        <button type="button" :disabled="disabled" @click="update({ ...defaultPalette, enabled: true })">
          <RotateCcw :size="14" aria-hidden="true" />恢复默认配色
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.palette-editor { border-top: 1px solid var(--ledger-line); padding: 6px 0; container-type: inline-size; }
.palette-switch,.palette-tools button { display: flex; align-items: center; gap: 8px; min-height: 44px; font-weight: 500; }
.palette-switch { width: 100%; font-size: 14px; }
.palette-switch svg { color: var(--ledger-text-secondary); }
.palette-switch span { display: flex; margin-left: auto; padding: 3px; border-radius: 99px; background: var(--ledger-control-line); width: 40px; }
.palette-switch span::after { content: ""; width: 18px; height: 18px; border-radius: 50%; background: var(--ledger-surface); }
.palette-switch[aria-checked="true"] span { background: var(--ledger-action); justify-content: flex-end; }
.palette-switch[aria-checked="true"] span::after { background: var(--ledger-text-on-action); }
.palette-grid { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 10px; margin-top: 8px; }
.palette-item { display: flex; gap: 2px; align-items: center; min-width: 0; padding: 6px 6px 6px 2px; border-radius: var(--ledger-control-radius); background: var(--ledger-surface-field); border: 1px solid var(--ledger-line); }
.palette-item:focus-within,.palette-editor button:focus-visible { outline: 2px solid var(--ledger-focus-ring); outline-offset: 2px; }
.palette-item.invalid { border-color: var(--ledger-error-text); }
.palette-chip { position: relative; display: grid; place-items: center; width: 44px; height: 44px; flex: none; }
.palette-chip span { width: 30px; height: 30px; border-radius: 50%; box-shadow: inset 0 0 0 1px var(--ledger-line); }
.palette-chip input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.palette-field { display: grid; align-content: center; min-width: 0; min-height: 44px; font-size: 12px; color: var(--ledger-text-secondary); }
.palette-field input { min-width: 0; width: 100%; font: 500 16px/1.35 ui-monospace,monospace; text-transform: uppercase; color: var(--ledger-text); background: none; border: 0; outline: none; padding: 0; }
.palette-tools { display: flex; flex-wrap: wrap; gap: 0 8px; padding-top: 4px; align-items: center; font-size: 12px; color: var(--ledger-text-secondary); }
.palette-tools button { margin-left: auto; color: var(--ledger-link); }
.palette-tools [role="alert"] { color: var(--ledger-error-text); }
@container (max-width: 594px) { .palette-grid { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px; } }
@container (max-width: 255px) { .palette-grid { grid-template-columns: 1fr; } }
</style>
