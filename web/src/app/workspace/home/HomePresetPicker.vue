<script setup lang="ts">
import { ChartPie, Check, ListOrdered, PanelsTopLeft, Target } from '@lucide/vue'
import { ref, watch } from 'vue'
import type { HomePreset } from '@/contracts/generated/model'
import { useIdentityCommands } from '@/modules/identity'
import { useWorkspacePreferencesStore } from '../workspacePreferences'
import { homePresetLabels } from './presets'

const preferences = useWorkspacePreferencesStore()
const commands = useIdentityCommands()
const icons = { overview: ChartPie, budget: Target, transactions: ListOrdered }
const error = ref('')
watch(() => preferences.owner, () => { error.value = '' })
async function select(preset: HomePreset) {
  if (!preferences.usesCustomHome && preferences.homePreset === preset) return
  error.value = ''
  const result = await preferences.chooseHomePreset(preset, commands.updateHomePreset)
  if (result === 'failed') error.value = '首页布局保存失败，请重试'
  if (result === 'custom') error.value = '账号布局已保存，本机仍使用自定义卡片'
}
function restore() {
  error.value = preferences.useCustomHome() ? '' : '无法读取本机布局，请重试'
}
</script>

<template>
  <fieldset class="presets" :disabled="preferences.savingPreset || preferences.editing" :aria-busy="preferences.savingPreset">
    <legend>首页布局</legend>
    <div class="choices">
      <button v-for="(title, key) in homePresetLabels" :key="key" type="button"
        :aria-pressed="!preferences.usesCustomHome && preferences.homePreset === key" @click="select(key)">
        <component :is="icons[key]" :size="18" aria-hidden="true" />
        <span>{{ title }}</span>
        <Check v-if="!preferences.usesCustomHome && preferences.homePreset === key" :size="16" aria-hidden="true" />
      </button>
      <button v-if="preferences.homeRevision" type="button" :aria-pressed="preferences.usesCustomHome" @click="restore">
        <PanelsTopLeft :size="18" aria-hidden="true" />
        <span>本机自定义</span>
        <Check v-if="preferences.usesCustomHome" :size="16" aria-hidden="true" />
      </button>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
  </fieldset>
</template>

<style scoped>
.presets { margin:16px 0 6px; min-width:0; border:0; padding:0; }
.presets legend { font-size:13px; color:var(--ledger-text-secondary); }
.choices { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(142px,100%),1fr)); gap:8px; margin-top:8px; }
.choices button { display:flex; align-items:center; gap:8px; min-height:46px; padding:9px 10px; font-size:14px; border:1px solid var(--ledger-line); border-radius:var(--ledger-control-radius); background:var(--ledger-surface); color:var(--ledger-text); }
.choices button > span { flex:1; text-align:start; }
.choices button[aria-pressed="true"] { border-color:var(--ledger-link); background:var(--ledger-surface-subtle); font-weight:600; }
.choices button[aria-pressed="true"] svg { color:var(--ledger-link); }
.choices button:focus-visible { outline:2px solid var(--ledger-focus-ring); outline-offset:2px; }
.choices button:hover:enabled { border-color:var(--ledger-link); }
.presets p { margin-top:8px; color:var(--ledger-warning-text); }
</style>
