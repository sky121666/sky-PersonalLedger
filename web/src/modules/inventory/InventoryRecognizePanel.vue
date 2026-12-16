<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { aiQueries } from '@/modules/ai'
import { useQueryIdentity } from '@/platform/query'
import { sessionRequestOptions } from '@/platform/http/sessionRequest'
import { uiFinanceButton } from '@/design-system/uiClasses'
import { inventoryApi, type InventoryRecognizeCandidate } from './api'

const emit = defineEmits<{ candidate: [value: InventoryRecognizeCandidate]; barcode: [value: string] }>()
const open = ref(false)
const identity = useQueryIdentity()
const { data, isFetching, isError } = useQuery(computed(() => ({
  ...aiQueries.providers(identity.value), enabled: open.value && identity.value.userId !== null,
})))
const providers = computed(() => data.value?.filter(p => p.enabled) ?? [])
const providerId = ref('')
const provider = computed(() => providers.value.find(p => p.id === providerId.value))
watch(providers, list => {
  if (!providerId.value && list[0]) providerId.value = list[0].id
}, { immediate: true })

type Detector = new () => { detect(image: ImageBitmap): Promise<{ rawValue: string }[]> }
const BarcodeReader = (window as Window & { BarcodeDetector?: Detector }).BarcodeDetector
const gallery = ref<HTMLInputElement>()
const text = ref(''), image = ref(''), filename = ref(''), barcodeHint = ref('')
const recognized = ref(false)
const error = ref(''), warnings = ref<string[]>([]), busy = ref(false)
let request = new AbortController()
function reset() {
  request.abort()
  request = new AbortController()
  image.value = filename.value = barcodeHint.value = error.value = text.value = providerId.value = ''
  recognized.value = false
  warnings.value = []
  busy.value = false
}
watch(identity, reset)
onBeforeUnmount(() => request.abort())

async function choose(file?: File) {
  if (!file || busy.value) return
  error.value = image.value = filename.value = barcodeHint.value = ''
  recognized.value = false
  warnings.value = []
  if (!['image/jpeg', 'image/png'].includes(file.type)) { error.value = '请选择 JPEG 或 PNG 图片'; return }
  if (file.size > 4 * 1024 * 1024) { error.value = '原图不能超过 4 MiB'; return }
  const { signal } = request
  busy.value = true
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = reject
      reader.readAsDataURL(file)
    })
    if (signal.aborted) return
    if (!/^data:image\/(jpeg|png);base64,(\/9j\/|iVBORw0KGgo)/.test(url)) throw Error()
    image.value = url
    filename.value = file.name
    if (!BarcodeReader) return
    const bitmap = await createImageBitmap(file)
    try {
      const code = (await new BarcodeReader().detect(bitmap))[0]?.rawValue.trim()
      if (signal.aborted) return
      if (!code || code.length > 64) throw Error()
      emit('barcode', code)
      barcodeHint.value = '已在本机读取条码，请核对'
    } finally { bitmap.close() }
  } catch {
    if (!signal.aborted) {
      if (image.value) barcodeHint.value = '未能自动读取条码，可改用 AI 识图或手动输入'
      else error.value = '无法读取图片，请选择有效的 JPEG 或 PNG'
    }
  } finally { if (!signal.aborted) busy.value = false }
}
function selectFile(event: Event) {
  const input = event.target as HTMLInputElement
  void choose(input.files?.[0])
  input.value = ''
}
function paste(event: ClipboardEvent) {
  const file = event.clipboardData?.files[0]
  if (!file) return
  event.preventDefault()
  void choose(file)
}
async function recognize() {
  const service = provider.value
  if (!service || busy.value || (!image.value && !text.value.trim())) return
  const { signal } = request
  busy.value = true
  error.value = ''
  recognized.value = false
  warnings.value = []
  try {
    const result = await inventoryApi.recognize({
      provider_id: service.id, expected_provider_updated_at: service.updated_at,
      ...(image.value ? { image_data_url: image.value } : { text: text.value.trim() }),
    }, sessionRequestOptions(identity.value, signal))
    if (signal.aborted) return
    warnings.value = result.warnings ?? []
    recognized.value = true
    emit('candidate', result)
  } catch (e) {
    if (!signal.aborted) error.value = '识别失败，已保留手填内容。' + (e instanceof Error ? e.message : '请稍后重试')
  } finally { if (!signal.aborted) busy.value = false }
}
</script>

<template>
  <details class="inventory-recognize" @toggle="open=($event.target as HTMLDetailsElement).open" @paste="paste">
    <summary>拍照 / 扫码 / 文字识别</summary>
    <fieldset v-if="open" :disabled="busy">
      <p v-if="!BarcodeReader">当前浏览器不支持图片自动读条码，可改用 AI 识图或手动输入</p>
      <label>拍照或选择图片（JPEG / PNG，最多 4 MiB）
        <input type="file" accept="image/jpeg,image/png" capture="environment" @change="selectFile" />
      </label>
      <input ref="gallery" hidden type="file" accept="image/jpeg,image/png" @change="selectFile" />
      <button type="button" class="inventory-link" @click="gallery?.click()">从相册选择</button>
      <p v-if="barcodeHint" role="status">{{ barcodeHint }}</p>
      <p v-if="image">{{ filename }} <button type="button" class="inventory-link" @click="image=filename=barcodeHint=''">移除图片</button></p>
      <label v-else>包装文字或小票（也可粘贴图片）
        <textarea v-model="text" rows="3" maxlength="2048" placeholder="粘贴商品描述或配料信息" />
      </label>
      <p v-if="isFetching">正在读取 AI 服务…</p>
      <p v-else-if="isError">无法读取 AI 服务，仍可直接手动填写</p>
      <p v-else-if="!providers.length">需先在 AI 设置启用模型，仍可直接手动填写</p>
      <template v-else>
        <label>AI 服务<select v-model="providerId"><option v-for="p in providers" :key="p.id" :value="p.id">{{ p.name }} · {{ p.model }}</option></select></label>
        <p>开始识别会把本次{{ image ? '图片' : '文字' }}发送给所选服务。请核对回填内容后再保存。</p>
        <button type="button" :class="uiFinanceButton" :disabled="!provider || (!image && !text.trim())" @click="recognize">开始识别</button>
      </template>
      <p v-if="busy" role="status">正在处理…</p>
      <p v-if="recognized" role="status">已回填，请核对后保存</p>
      <p v-if="error" role="alert" class="inventory-error">{{ error }}</p>
      <p v-for="(warning, i) in warnings" :key="i" role="status">{{ warning }}</p>
    </fieldset>
  </details>
</template>
