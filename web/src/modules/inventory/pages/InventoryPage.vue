<script setup lang="ts">
import {
  uiFinancePrimaryButton,
  uiInventoryHint,
  uiFinanceButton
} from '@/design-system/uiClasses'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter, type RouteLocationNormalized } from 'vue-router'
import { Plus, Search, SlidersHorizontal, RefreshCw, Package, ChevronRight, ChevronDown, Archive, CalendarClock, X } from '@lucide/vue'
import FinancePage from '@/design-system/components/FinancePage.vue'
import AppDialog from '@/design-system/components/AppDialog.vue'
import ActionMenu from '@/design-system/components/ActionMenu.vue'
import ItemAppearance from '../ItemAppearance.vue'
import AppearancePicker from '../AppearancePicker.vue'
import InventoryCategoryNav from '../InventoryCategoryNav.vue'
import InventoryCategoryPicker from '../InventoryCategoryPicker.vue'
import InventoryCategoryManager from '../InventoryCategoryManager.vue'
import { categoryPath } from '../browse'
import { useInventoryBrowse } from '../useInventoryBrowse'
import InventoryAttentionList from '../InventoryAttentionList.vue'
import { useInventoryAttention } from '../useInventoryAttention'
import { selectInventoryAttentionItems } from '../attention'
import InventoryItemDetails from '../InventoryItemDetails.vue'
import InventoryRecognizePanel from '../InventoryRecognizePanel.vue'
import { matchExistingInventoryItem, batchExpiryLabel } from '../itemDisplay'
import type { InventoryRecognizeCandidate, InventoryItem, StockBatch, StockStatus, ItemCategory, Appearance, ItemKind } from '../api'
import { useInventoryCommands } from '../commands'
import { useInventoryData } from '../queries'
import { resolveAppearance, stockSummary, statusLabels } from '../domain'
import { formatLocalDate } from '@/utils/localDate'
import '@/assets/inventory.css'
import { useIdentityReads } from '@/modules/identity/index'
import { useQueryIdentity } from '@/platform/query'
import { createIdempotencyKey } from '@/utils/formSubmission'
import { SessionUnavailableError } from '@/utils/tokenRefreshPolicy'
import { readPending, writePending, clearPending, type PendingInventory, type InventoryItemDraft } from '../pending'
import { continuityName, continuityStyle, runContinuity } from '@/design-system/continuity'
const route = useRoute(), router = useRouter()
const { data, initialLoading, loading, error: readError, reload } = useInventoryData()
const inventoryApi = useInventoryCommands()
const identityReads = useIdentityReads()
const queryIdentity = useQueryIdentity()
const busy = ref(false), error = ref(''), formError = ref('')
watch(readError, value => { error.value = value }, { immediate: true })
const categoryQuery = ref(''), notice = ref('')
const {
  medicineCount, restockCount, query, categoryFilter, locationFilter, showArchived, dateFilter, today, tab, title,
  activeCategories, locations, lookup, scope, visibleItems, expiryRows, displayRows, currentCategory,
  rootCategory, baseCategory, filterCategories, hasFilters, filterCount, filterOpen,
  filterTrigger, addTrigger, filterDraft, draftCount, openFilters, resetFilterDraft,
  applyFilters, rowExpiry, rowLocation,
} = useInventoryBrowse(data)
const { snoozed, snooze, snoozeError } = useInventoryAttention(() => tab.value === 'all')
const attention = computed(() => selectInventoryAttentionItems(data.value.items, today.value, snoozed.value))
async function quickChange(item: InventoryItem, batch?: StockBatch, delta?: number) {
  if (busy.value || loading.value) return
  busy.value = true
  formError.value = error.value = ''
  try {
    if (batch && delta && batch.quantity != null) {
      const quantity = Math.round((batch.quantity + delta) * 100) / 100
      if (quantity <= 0) await inventoryApi.finishBatch(item, batch)
      else {
        const { location, expires_on, unit, opened_on, status, version } = batch
        await inventoryApi.updateBatch(item.id, batch.id, { location, expires_on, unit, opened_on, status, version, quantity })
      }
    } else if (batch) await inventoryApi.finishBatch(item, batch)
    else await inventoryApi.setRestock(item, !item.need_restock)
    if (editor.value === 'item') { finishEditor(); notice.value = '已加入待买清单' }
  } catch (e) {
    if (editor.value || selected.value) formError.value = message(e)
    else error.value = message(e)
  } finally { busy.value = false }
}
const kinds: Record<ItemKind, string> = { food:'食品', daily:'日用品', maternal:'母婴', medicine:'药品与医疗用品', durable:'耐用品', pet:'宠物用品', other:'其他' }
const selectedId = ref(''), selected = computed(() => data.value.items.find(i => i.id === selectedId.value))
const itemTrigger = ref<HTMLElement | null>(null)
const detailEditorTrigger = ref<HTMLElement | null>(null)
const detailSourceKey = ref('')
const detailLastRowKey = ref('')
const detailDialogId = ref('')
const detailName = computed(() => detailDialogId.value ? continuityName('inventory', detailDialogId.value) : undefined)
async function openItem(id: string, rowKey: string, event: MouseEvent) {
  formError.value = ''
  itemTrigger.value = event.currentTarget as HTMLElement
  detailEditorTrigger.value = null
  detailSourceKey.value = rowKey
  detailLastRowKey.value = rowKey
  detailDialogId.value = id
  await nextTick()
  await runContinuity(async () => {
    detailSourceKey.value = ''
    selectedId.value = id
    await nextTick()
  })
}
async function closeItem() {
  const sourceItemId = detailDialogId.value
  const preferredKey = detailLastRowKey.value
  const hasPreferred = preferredKey && displayRows.value.some(row => (row.batch?.id || row.item.id) === preferredKey)
  const fallbackRow = displayRows.value.find(row => row.item.id === sourceItemId)
  const targetKey = hasPreferred ? preferredKey : (fallbackRow ? (fallbackRow.batch?.id || fallbackRow.item.id) : '')
  await runContinuity(async () => {
    selectedId.value = ''
    detailSourceKey.value = targetKey
    await nextTick()
  })
  detailSourceKey.value = ''
  detailLastRowKey.value = ''
  detailDialogId.value = ''
}
function beginDetailEditor(kind: 'item' | 'batch', trigger: HTMLElement, batch?: StockBatch) {
  if (!selected.value) return
  detailEditorTrigger.value = trigger
  begin(kind, selected.value, batch)
}
const pickerTarget = ref<'browse'|'item'|null>(null)
const pageActions = computed(() => [{id:'categories',label:'管理分类',icon:SlidersHorizontal},{id:'archive',label:showArchived.value?'查看未归档':'查看归档',icon:Archive},{id:'refresh',label:'刷新物品',icon:RefreshCw}])
function pageAction(action: string) { if(action==='refresh') {void load();return} if(action==='categories') switchTab('categories'); else if(tab.value==='restock') void router.push({path:'/inventory',query:{archived:'1'}}); else showArchived.value=!showArchived.value }
function selectBrowse(id: string) { pickerTarget.value=null; void router.push({path:'/inventory',query:{...route.query,view:route.query.view,category_id:id||undefined}}) }
function selectCategory(id: string) { if(pickerTarget.value==='item') {form.category_id=id;pickerTarget.value=null} else selectBrowse(id) }
function clearFilters() { void router.replace({query:{view:route.query.view}}) }
const editor = ref<'item'|'batch'|'category'|null>(null), editingItem = ref<Pick<InventoryItem,'id'|'version'|'archived'>|null>(null), editingBatch = ref<StockBatch|null>(null), editingCategory = ref<ItemCategory|null>(null)
const emptyFields = { barcode:'', quantity:null as number | null | '', unit:'', opened_on:'' }
const form = reactive({ ...emptyFields, need_restock:false, name:'', spec:'', category_id:'', appearance:null as Appearance|null, location:'', status:'have' as StockStatus, expires_on:'', parent_id:'', kind:'other' as ItemKind, sort_order:0 })
const appearanceOpen = ref(false), discardOpen = ref(false), archiveTarget = ref<InventoryItem|ItemCategory|null>(null)
const deleting = ref(false)
const deleteBlocked = computed(() => data.value.items.some(i=>i.category_id===archiveTarget.value?.id)||data.value.categories.some(c=>c.parent_id===archiveTarget.value?.id))
function categoryAction(action: string, category: ItemCategory) {
  if(busy.value || loading.value) return
  if(action==='edit') begin('category',undefined,undefined,category)
  else if(action==='archive') askArchive(category)
  else { askArchive(category); deleting.value=true }
}
async function removeCategory() {
  if(!archiveTarget.value || busy.value || loading.value) return
  const target=archiveTarget.value
  busy.value=true; formError.value=''
  try {
    await inventoryApi.deleteCategory(target.id,target.version)
    notice.value=`已删除「${target.name}」`; archiveTarget.value=null
  } catch(e) { formError.value=message(e) } finally { busy.value=false }
}
const editorFocus = ref('input')
let initialForm = ''
let suspended: { form: typeof form; initial: string; item: Pick<InventoryItem,'id'|'version'|'archived'>|null } | null = null
const parentOptions = computed(() => data.value.categories.filter(c => !c.parent_id && c.id!==editingCategory.value?.id && (!c.archived||c.id===editingCategory.value?.parent_id) && (!editingCategory.value || c.kind===editingCategory.value.kind)))
const recognized = ref<InventoryRecognizeCandidate | null>(null)
function applyCandidate(candidate: InventoryRecognizeCandidate) {
  for (const key of ['name','spec','barcode','category_id','location','unit','expires_on','opened_on'] as const) {
    if (candidate[key]) form[key] = candidate[key]
  }
  if (candidate.quantity != null) form.quantity = candidate.quantity
  recognized.value = candidate
}
watch(() => [form.name, form.barcode], () => { recognized.value = null }, { flush: 'sync' })
const duplicate = computed(() => {
  const match = matchExistingInventoryItem(data.value.items, form)
  const candidate = recognized.value
  const item = candidate?.matched_item_id && data.value.items.find(i => !i.archived && i.id === candidate.matched_item_id)
  return item && match?.reason !== 'barcode' ? { item, reason: candidate.match_reason } : match
})
const duplicates = computed(() => {
  if (!duplicate.value) return []
  const { item, reason } = duplicate.value
  return reason === 'barcode' ? [item] : [item, ...data.value.items.filter(i => !i.archived && i.id !== item.id &&
    i.name.trim().toLocaleLowerCase() === form.name.trim().toLocaleLowerCase())]
})
function batchFields(f: typeof form) {
  return { location:f.location, status:f.status, expires_on:f.expires_on, quantity:f.quantity === '' ? null : f.quantity,
    unit:f.unit, opened_on:f.opened_on }
}
function replenish(item: InventoryItem) { if(busy.value || loading.value) return; if(form.need_restock) form.status='have';editingItem.value=item;editingBatch.value=null;editor.value='batch';initialForm=JSON.stringify(form) }
const hasCategoryChildren = computed(() => data.value.categories.some(c=>c.parent_id===editingCategory.value?.id))
const duplicateCategory = computed(() => data.value.categories.find(c=>c.id!==editingCategory.value?.id && (c.parent_id||'')===form.parent_id && c.name.trim().toLocaleLowerCase()===form.name.trim().toLocaleLowerCase()))
function captureDraft(): InventoryItemDraft | undefined {
  if(!suspended) return
  const f=suspended.form, original=suspended.item
  return {item:{...(f.need_restock ? {need_restock:true} : {}),name:f.name,barcode:f.barcode,spec:f.spec,category_id:f.category_id||null,appearance:f.appearance},batch:batchFields(f),editing:original?{id:original.id,version:original.version,archived:original.archived}:null}
}
function restoreDraft(draft: InventoryItemDraft) {
  if(suspended) return
  suspended={form:{...form,...draft.item,...draft.batch,category_id:draft.item.category_id||''},initial:'{}',item:draft.editing}
}
function finishEditor(categoryId?: string) {
  appearanceOpen.value=false
  if(suspended) {
    const saved=suspended; suspended=null; Object.assign(form,saved.form)
    if(categoryId) form.category_id=categoryId
    editingItem.value=saved.item; editingBatch.value=null; editingCategory.value=null; initialForm=saved.initial; editor.value='item'; formError.value=''
    editorFocus.value='button[aria-label="物品分类"]'
  } else editor.value=null
}
function beginCategory(parentId='') {
  const fromItem=pickerTarget.value==='item'; pickerTarget.value=null
  const saved=fromItem ? {form:{...form},initial:initialForm,item:editingItem.value} : null
  begin('category')
  if(editor.value!=='category') return
  suspended=saved
  form.parent_id=parentId;form.kind=lookup(parentId)?.kind||'other';initialForm=JSON.stringify(form)
}

const pending = ref<PendingInventory|null>(null), owner = ref(''), pendingError = ref('')
let leaving: ((value: boolean) => void) | null = null
const dirty = () => (!!editor.value && JSON.stringify(form)!==initialForm) || (!!suspended && JSON.stringify(suspended.form)!==suspended.initial)
function beforeUnload(event: BeforeUnloadEvent) { if (dirty() || busy.value) { event.preventDefault(); event.returnValue='' } }
function guard(to: RouteLocationNormalized) { if(to.name==='login') return true; if(busy.value) return false; if((pending.value&&!suspended) || !dirty()) return true; discardOpen.value=true; return new Promise<boolean>(resolve=>{leaving=resolve}) }
onBeforeRouteLeave(guard); onBeforeRouteUpdate(guard)
function keepEditing() { discardOpen.value=false; leaving?.(false); leaving=null }
async function discard() {
  discardOpen.value=false
  // Remove the confirmation before the editor so focus returns in stack order.
  await nextTick()
  if(leaving) { suspended=null;editor.value=null;leaving(true);leaving=null } else finishEditor()
}
async function checkPending() {
  const identity = queryIdentity.value
  try {
    const profile = await identityReads.profile()
    if (identity !== queryIdentity.value) return
    owner.value = `${profile.id}:${profile.created_at}`
    pending.value = readPending(sessionStorage, owner.value)
  } catch(e) { if (identity === queryIdentity.value) pendingError.value = message(e) }
}
watch(queryIdentity, () => {
  owner.value = ''
  pending.value = null
  pendingError.value = ''
  if(queryIdentity.value.userId !== null) void checkPending()
}, { immediate: true })
async function resolvePending() {
  if(!pending.value || !owner.value || busy.value || loading.value) return
  busy.value=true; formError.value=''; pendingError.value=''
  const p=pending.value
  const originalOwner=owner.value, originalIdentity=queryIdentity.value, requestId=p.requestId
  const sameOperation=()=>owner.value===originalOwner && queryIdentity.value===originalIdentity && pending.value?.requestId===requestId
  function ownsPending() {
    if(!sameOperation()) return false
    const stored=readPending(sessionStorage,originalOwner)
    if(stored?.requestId!==requestId) { pending.value=stored; return false }
    return true
  }
  try {
    let createdCategory: ItemCategory|undefined
    if(p.kind==='item') await inventoryApi.create({...p.body,request_id:requestId})
    else if(p.kind==='batch') await inventoryApi.addBatch(p.itemId,{...p.body,request_id:requestId})
    else createdCategory=await inventoryApi.createCategory({...p.body,request_id:requestId})
    if(!ownsPending()) return
    clearPending(sessionStorage,originalOwner); pending.value=null
    if(createdCategory) notice.value=`已保存分类「${createdCategory.name}」`
    if(p.kind==='category'&&p.draft) restoreDraft(p.draft)
    finishEditor(createdCategory?.id)
  } catch(e) {
    if(!sameOperation()) return
    try {
      if(!ownsPending()) return
      formError.value=message(e); const status=(e as {status?:number})?.status
      if(!(e instanceof SessionUnavailableError) && status && [400,403,404,422].includes(status)) {
        clearPending(sessionStorage,originalOwner); pending.value=null
        // After reload/login this is the only remaining copy of the item draft.
        // A rejected category must not discard it with the rejected request.
        if(p.kind==='category' && p.draft && !editor.value) {
          restoreDraft(p.draft);finishEditor();formError.value=`分类未保存：${message(e)}。物品草稿已恢复。`
        }
      }
    } catch { if(sameOperation()) pendingError.value='会话存储不可用，请稍后重试。' }
  } finally { busy.value=false }
}
function resetForm() { recognized.value=null; Object.assign(form, { ...emptyFields, need_restock:false,name:'',spec:'',category_id:'',appearance:null,location:'',status:'have',expires_on:'',parent_id:'',kind:'other',sort_order:0 }); formError.value = '' }
function begin(kind: 'item'|'batch'|'category', item?: InventoryItem, batch?: StockBatch, category?: ItemCategory) {
  if(busy.value || loading.value) return
  notice.value=''
  if(pending.value || pendingError.value) { error.value='请先确认上次保存。'; return }
  editorFocus.value='input';resetForm(); editingItem.value = item ?? null; editingBatch.value = batch ?? null; editingCategory.value = category ?? null
  if (kind === 'item' && item) Object.assign(form, {name:item.name,barcode:item.barcode ?? '',spec:item.spec,category_id:item.category_id || '',appearance:item.appearance ? {...item.appearance} : null})
  else if (kind === 'item') {
    if (tab.value === 'restock') Object.assign(form, { status: 'none', need_restock: true })
    form.category_id=activeCategories.value.find(c=>c.id===categoryFilter.value)?.id || (tab.value==='medicines'?activeCategories.value.find(c=>c.kind==='medicine'&&!c.parent_id)?.id:'') || ''
    form.location=locations.value.includes(locationFilter.value)?locationFilter.value:''
  }
  if(kind==='batch'&&!batch) form.location=locations.value.includes(locationFilter.value)?locationFilter.value:''
  if (kind === 'batch' && batch) Object.assign(form, {quantity:batch.quantity ?? null,unit:batch.unit ?? '',opened_on:batch.opened_on ?? '',location:batch.location,status:batch.status,expires_on:batch.expires_on})
  if (kind === 'category' && category) Object.assign(form, {name:category.name,parent_id:category.parent_id||'',kind:category.kind,sort_order:category.sort_order,appearance:category.appearance ? {...category.appearance} : null})
  editor.value = kind; initialForm = JSON.stringify(form)
}
function closeEditor() { if (busy.value) return; if(pending.value) { editor.value=null; return } if (JSON.stringify(form) !== initialForm) discardOpen.value = true; else finishEditor() }
function switchTab(value: string, resetFilters = false) {
  const query = resetFilters ? {} : route.query
  void router.push({ path: '/inventory', query: { ...query, view: value === 'all' ? undefined : value, archived: undefined } })
}
function appearanceFor(item: Pick<InventoryItem,'category_id'|'appearance'>) { return resolveAppearance(item, data.value.categories) }
const defaultAppearance = computed(() => appearanceFor({ category_id: editor.value === 'category' ? form.parent_id || null : form.category_id || null, appearance:null }))
function message(e: unknown) { return e instanceof Error ? e.message : '操作失败，请重试' }
async function load() {
  if(busy.value) return
  error.value=''
  try { await reload() }
  catch(e) { error.value=message(e) }
}
async function initialize() { if(busy.value || loading.value) return; busy.value=true; error.value=''; try { await inventoryApi.initialize() } catch(e) { error.value=message(e) } finally { busy.value=false } }
async function save() {
  if(busy.value || loading.value) return
  if(pending.value) return resolvePending()
  formError.value=''
  try {
    if(!owner.value || pendingError.value) throw Error('请刷新并确认上次保存结果。')
    const batch={...batchFields(form),location:form.location.trim(),unit:form.unit.trim()}
    if (batch.quantity != null && (!Number.isFinite(batch.quantity) || batch.quantity < 0.01 || batch.quantity > 1000000)) {
      throw Error('数量应在 0.01 至 1000000 之间，也可留空')
    }
    if (batch.quantity != null && Math.abs(batch.quantity * 100 - Math.round(batch.quantity * 100)) >= 1e-6) {
      throw Error('数量最多保留两位小数')
    }
    const item={name:form.name.trim(),barcode:form.barcode.trim(),spec:form.spec.trim(),category_id:form.category_id||null,appearance:form.appearance}
    const parent=lookup(form.parent_id), category={name:form.name.trim(),parent_id:form.parent_id||null,kind:parent?.kind ?? form.kind,appearance:form.appearance,sort_order:Number(form.sort_order)}
    let creating: PendingInventory|null=null
    if(editor.value==='item' && !editingItem.value) creating={version:1,kind:'item',requestId:createIdempotencyKey(),body:{...item,batch,...(form.need_restock?{need_restock:true}:{})}}
    if(editor.value==='batch' && editingItem.value && !editingBatch.value) creating={version:1,kind:'batch',requestId:createIdempotencyKey(),itemId:editingItem.value.id,body:batch}
    if(editor.value==='category' && !editingCategory.value) creating={version:1,kind:'category',requestId:createIdempotencyKey(),body:category,...(suspended?{draft:captureDraft()}: {})}
    if(creating) { writePending(sessionStorage,owner.value,creating); pending.value=creating; await resolvePending(); return }
    busy.value=true
    if(editor.value==='item' && editingItem.value) await inventoryApi.update(editingItem.value.id,{...item,archived:editingItem.value.archived,version:editingItem.value.version})
    else if(editor.value==='batch' && editingItem.value && editingBatch.value) await inventoryApi.updateBatch(editingItem.value.id,editingBatch.value.id,{...batch,version:editingBatch.value.version})
    else if(editor.value==='category' && editingCategory.value) await inventoryApi.updateCategory(editingCategory.value.id,{...category,archived:editingCategory.value.archived,version:editingCategory.value.version})
    finishEditor()
  } catch(e) { formError.value=message(e); if ((e as {status?:number})?.status===409) formError.value+='；请关闭并刷新后重新编辑。' }
  finally { busy.value=false }
}
async function archive() {
  if(!archiveTarget.value || busy.value || loading.value) return
  busy.value=true; formError.value=''
  const target=archiveTarget.value
  try {
    if('batches' in target) await inventoryApi.update(target.id,{name:target.name,barcode:target.barcode,spec:target.spec,category_id:target.category_id,appearance:target.appearance,version:target.version,archived:!target.archived})
    else await inventoryApi.updateCategory(target.id,{name:target.name,parent_id:target.parent_id,kind:target.kind,appearance:target.appearance,sort_order:target.sort_order,version:target.version,archived:!target.archived})
    archiveTarget.value=null; selectedId.value=''
  } catch(e) { formError.value=message(e) } finally { busy.value=false }
}
function askArchive(target: InventoryItem|ItemCategory) { if(busy.value || loading.value) return; deleting.value=false; formError.value=''; archiveTarget.value=target }
function dateLabel(batch: StockBatch) { return batchExpiryLabel(batch.expires_on, today.value) }
function refreshDate() { today.value=formatLocalDate() }
let dateTimer: ReturnType<typeof setInterval> | undefined
onMounted(() => { window.addEventListener('beforeunload',beforeUnload); dateTimer=setInterval(refreshDate,60000); window.addEventListener('focus',refreshDate) })
onBeforeUnmount(() => { leaving?.(false); window.removeEventListener('beforeunload',beforeUnload); clearInterval(dateTimer); window.removeEventListener('focus',refreshDate) })
</script>

<template>
  <FinancePage class="inventory-shell" :title="title" :back-label="tab!=='all'?'返回物品':undefined" @back="switchTab('all')" :context="tab==='categories' ? `${data.categories.length} 个分类` : tab==='expiry'?`${expiryRows.length} 批`:`${visibleItems.length} 种物品`">
    <template #actions>
      <button v-if="tab==='all'||tab==='medicines'" class="finance-button inventory-expiry-link" aria-label="到期清单" @click="switchTab('expiry')"><CalendarClock :size="17" /><span class="inventory-desktop-label">到期清单</span><span class="inventory-mobile-label">到期</span></button>
      <button ref="addTrigger" :class="uiFinancePrimaryButton" :disabled="loading||busy" :aria-label="tab==='categories'?'添加分类':tab==='restock'?'添加待买':'添加物品'" @click="($event.currentTarget as HTMLElement).focus({ preventScroll: true }); begin(tab==='categories'?'category':'item')"><Plus :size="17" /><span>{{ tab==='categories'?'添加分类':tab==='restock'?'添加待买':'添加' }}</span></button>
      <ActionMenu label="物品更多操作" :actions="pageActions" @action="pageAction" />
    </template>
    <div class="inventory-page">
      <nav v-if="['all','medicines','restock'].includes(tab)" class="inventory-tabs inventory-views" aria-label="物品视图">
        <button :aria-pressed="tab==='all'" @click="switchTab('all', true)">全部物品</button>
        <button :aria-pressed="tab==='medicines'" @click="switchTab('medicines', true)">药箱 {{ medicineCount }}</button>
        <button :aria-pressed="tab==='restock'" @click="switchTab('restock', true)">待买清单 {{ restockCount }}</button>
      </nav>
      <section v-if="tab==='all' && !showArchived && attention.length" class="inventory-today" aria-label="今日待办">
        <h2>今日待办</h2>
        <InventoryAttentionList :rows="attention" :disabled="busy||loading" @snooze="snooze" />
        <p v-if="snoozeError" role="alert">{{ snoozeError }}</p>
      </section>
      <InventoryCategoryNav v-if="tab==='all'"  :categories="data.categories" :selected="categoryFilter" @select="selectBrowse" @more="pickerTarget='browse'" />
      <p v-if="tab==='medicines'" :class="uiInventoryHint">药品用途的全部分类 <button class="inventory-link" @click="switchTab('all')">查看全部物品</button></p>
      <p v-if="!loading&&!error&&scope.status==='unavailable'" role="status" class="inventory-error">这个分类已不可用。<button class="inventory-link" @click="selectBrowse('')">查看全部分类</button></p>
      <p v-else-if="!loading&&!error&&categoryFilter && !activeCategories.some(c=>c.id===categoryFilter)" role="status" :class="uiInventoryHint">当前分类已归档，历史物品仍保留。<button class="inventory-link" @click="switchTab('categories')">管理分类</button></p>
      <div v-if="pending || pendingError" class="inventory-error" role="status"><p>{{ pendingError || '保存结果待确认，请重试。' }}</p><button v-if="pending" :class="uiFinanceButton" :disabled="busy||loading" @click="resolvePending">确认上次保存</button><p v-if="formError">{{ formError }}</p></div>
      <p v-if="error" role="alert" class="inventory-error">{{ error }} <button class="inventory-link" @click="load">重试</button></p>
      <p v-if="notice" :class="uiInventoryHint" role="status">{{ notice }}</p>
      <p v-if="loading" role="status" :class="uiInventoryHint">正在加载物品…</p>
      <section v-if="!initialLoading && !data.categories.length && !data.items.length && !error && tab!=='categories'" class="inventory-empty"><Package :size="28" aria-hidden="true" /><div class="inventory-empty-copy"><h2>家里有什么，一眼就知道</h2><p>记录物品和存放位置，需要时再添加到期日。</p></div><button :class="uiFinancePrimaryButton" :disabled="loading||busy" @click="initialize">启用物品管理</button></section>
      <template v-else-if="!initialLoading">
        <div v-if="tab==='categories'||hasFilters" class="inventory-toolbar">
          <label v-if="tab==='categories'" class="inventory-search"><Search :size="17" /><input v-model="categoryQuery" type="search" aria-label="搜索分类" placeholder="搜索分类名称" /></label>
          <label v-else class="inventory-search"><Search :size="17" /><input v-model="query" aria-label="搜索物品" placeholder="搜索名称、规格或条码" /></label>
          <div v-if="tab!=='categories'" class="inventory-desktop-filters">
            <label v-if="tab!=='expiry' && ((rootCategory && filterCategories.length) || (categoryFilter && categoryFilter!==baseCategory))" class="inventory-filter-select"><span>{{ rootCategory?'子类':'分类' }}</span><select v-model="categoryFilter" :aria-label="rootCategory?'筛选子分类':'筛选分类'">
              <option :value="baseCategory">全部</option>
              <option v-if="categoryFilter!==baseCategory&&!filterCategories.some(c=>c.id===categoryFilter)" :value="categoryFilter">{{ currentCategory?.name||'分类不可用' }}</option>
              <option v-for="c in filterCategories" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select><ChevronDown :size="14" aria-hidden="true" /></label>
            <label class="inventory-filter-select"><span>位置</span><select v-model="locationFilter" aria-label="筛选位置"><option value="">全部</option><option v-if="locationFilter&&!locations.includes(locationFilter)" :value="locationFilter">{{ locationFilter }}（已无库存）</option><option v-for="location in locations" :key="location">{{ location }}</option></select><ChevronDown :size="14" aria-hidden="true" /></label>
          </div>
          <button v-if="tab!=='categories'" type="button" class="finance-button inventory-filter-trigger" aria-label="筛选物品" aria-haspopup="dialog" :aria-expanded="filterOpen" @click="openFilters"><SlidersHorizontal :size="17" />筛选<span v-if="filterCount" class="inventory-filter-count">{{ filterCount }}</span></button>
          <label v-if="tab==='categories'||showArchived" class="inventory-archive-filter"><input v-model="showArchived" type="checkbox" />已归档</label>
        </div>
        <div v-if="tab!=='categories' && (currentCategory?.parent_id||locationFilter)" class="inventory-filter-chips" aria-label="已选筛选">
          <button v-if="currentCategory?.parent_id" type="button" :aria-label="`清除子分类 ${currentCategory.name}`" @click="categoryFilter=baseCategory">{{ currentCategory.name }}<X :size="13" /></button>
          <button v-if="locationFilter" type="button" :aria-label="`清除位置 ${locationFilter}`" @click="locationFilter=''">{{ locationFilter }}<X :size="13" /></button>
        </div>
        <template v-if="tab==='categories'">
          <InventoryCategoryManager :categories="data.categories" :query="categoryQuery" :archived="showArchived" :busy="busy||loading" @edit="begin('category',undefined,undefined,$event)" @action="categoryAction" @create="beginCategory" />
          <button v-if="categoryQuery" class="inventory-link" @click="categoryQuery=''">清除搜索</button>
        </template>
        <template v-else>
          <div v-if="tab==='expiry'" class="inventory-expiry-controls">
            <button type="button" :class="uiFinanceButton" aria-label="筛选到期分类" aria-haspopup="dialog" @click="pickerTarget='browse'">{{ categoryFilter?categoryPath(data.categories,categoryFilter):'全部分类' }}<ChevronRight :size="16" /></button>
            <div class="inventory-tabs inventory-date-tabs" role="group" aria-label="到期筛选"><button v-for="d in [{id:'soon',label:'七天内到期'},{id:'expired',label:'已过期'},{id:'undated',label:'未填日期'},{id:'later',label:'以后到期'}]" :key="d.id" :aria-pressed="dateFilter===d.id" @click="dateFilter=d.id">{{ d.label }}</button></div>
          </div>
          <div v-if="displayRows.length" class="inventory-list">
            <template v-for="{item,batch,state} in displayRows" :key="batch?.id||item.id">
            <button class="inventory-row inventory-row-button" :aria-label="`查看 ${item.name}`" :style="continuityStyle((batch?.id||item.id) === detailSourceKey ? continuityName('inventory', item.id) : undefined)" @click="openItem(item.id, batch?.id||item.id, $event)">
              <ItemAppearance :appearance="appearanceFor(item)" />
              <span class="inventory-row-main"><strong>{{ item.name }}<span v-if="item.spec" class="inventory-spec">{{ item.spec }}</span></strong>
                <small v-if="batch">{{ batch.location||'未设位置' }} · {{ dateLabel(batch) }}</small>
                <template v-else><small>{{ lookup(item.category_id)?.name||'未分类' }} · {{ rowLocation(item) }}</small>
                  <small v-if="item.batches.some(b=>b.status==='unknown')&&stockSummary(item)!=='unknown'">部分库存待确认</small>
                </template>
              </span>
              <span class="inventory-row-status"><span class="stock-badge" :data-state="batch?state:stockSummary(item)">{{ statusLabels[batch?.status||stockSummary(item)] }}</span><small v-if="!batch && rowExpiry(item)" :data-state="rowExpiry(item)?.state">{{ rowExpiry(item)?.label }}</small></span><ChevronRight :size="16" />
            </button>
            <div v-if="tab==='restock'" class="inventory-restock-actions">
              <button :class="uiFinancePrimaryButton" :disabled="busy||loading" @click="begin('batch',item)">已买补货</button>
              <button :class="uiFinanceButton" :disabled="busy||loading" @click="quickChange(item)">移出待买</button>
            </div>
            </template>
          </div>
          <section v-else class="inventory-empty"><Package :size="26" /><h2>{{ tab==='expiry'?'这个分组暂无物品':query||locationFilter?'没有匹配的物品':tab==='restock'?'暂无待买物品':tab==='medicines'?'药箱里暂无物品':showArchived?'没有归档物品':categoryFilter?`${lookup(categoryFilter)?.name||'这个分类'}里还没有物品`:'从家里常用的物品开始' }}</h2><button v-if="query||locationFilter||scope.status==='unavailable'" :class="uiFinanceButton" @click="clearFilters">清除筛选</button><button v-else-if="!showArchived&&tab!=='expiry'" :class="uiFinanceButton" @click="($event.currentTarget as HTMLElement).focus({ preventScroll: true }); begin('item')">添加第一个物品</button></section>
        </template>
      </template>
    </div>
  </FinancePage>
  <AppDialog v-if="filterOpen" title="筛选物品" sheet :return-focus="filterTrigger" :fallback-focus="addTrigger" @close="filterOpen=false">
    <div class="inventory-filter-sheet">
      <fieldset v-if="filterCategories.length || categoryFilter"><legend>{{ rootCategory?'子分类':'分类' }}</legend><div class="inventory-filter-options">
        <button type="button" :aria-pressed="filterDraft.category===baseCategory" @click="filterDraft.category=baseCategory">{{ rootCategory?'全部子类':'全部分类' }}</button>
        <button v-if="categoryFilter!==baseCategory&&!filterCategories.some(c=>c.id===categoryFilter)" type="button" :aria-pressed="filterDraft.category===categoryFilter" @click="filterDraft.category=categoryFilter">{{ currentCategory?.name||'分类不可用' }}</button>
        <button v-for="c in filterCategories" :key="c.id" type="button" :aria-pressed="filterDraft.category===c.id" @click="filterDraft.category=c.id">{{ c.name }}</button>
      </div></fieldset>
      <fieldset><legend>存放位置</legend><div class="inventory-filter-options">
        <button type="button" :aria-pressed="!filterDraft.location" @click="filterDraft.location=''">全部位置</button>
        <button v-if="locationFilter&&!locations.includes(locationFilter)" type="button" :aria-pressed="filterDraft.location===locationFilter" @click="filterDraft.location=locationFilter">{{ locationFilter }}（已无库存）</button>
        <button v-for="place in locations" :key="place" type="button" :aria-pressed="filterDraft.location===place" @click="filterDraft.location=place">{{ place }}</button>
      </div></fieldset>
    </div>
    <template #footer><button type="button" :class="uiFinanceButton" @click="resetFilterDraft">重置</button><button type="button" :class="uiFinancePrimaryButton" @click="applyFilters">显示 {{ draftCount }} {{ tab==='expiry'?'批':'种物品' }}</button></template>
  </AppDialog>
  <InventoryItemDetails v-if="selected" :key="selected.id" :item="selected" :categories="data.categories" :location="locationFilter" :today="today"
    :return-focus="itemTrigger" :fallback-focus="addTrigger" :disabled="busy||loading" :continuity-name="detailName"
    :error="formError" @toggle-restock="quickChange(selected)" @finish="quickChange(selected,$event)" @step="(batch, delta) => selected && quickChange(selected, batch, delta)" @close="closeItem" @edit="beginDetailEditor('item', $event)" @update-batch="(batch, trigger) => beginDetailEditor('batch', trigger, batch)" @restock="beginDetailEditor('batch', $event)" @archive="askArchive(selected)" />
  <AppDialog v-if="editor" :key="editor" :title="editor==='category'?(editingCategory?'编辑分类':'添加分类'):editor==='batch'?(editingBatch?'更新库存':'补一批'):(editingItem?'编辑物品':tab==='restock'?'添加待买':'添加物品')" :busy="busy" :initial-focus="editorFocus" :return-focus="selected ? detailEditorTrigger : null" @close="closeEditor">
    <form id="inventory-editor" @submit.prevent="save">
      <fieldset class="inventory-form" :disabled="busy || loading || !!pending">
        <template v-if="editor!=='batch'">
          <InventoryRecognizePanel v-if="editor==='item' && !editingItem" @candidate="applyCandidate" @barcode="form.barcode=$event" />
          <div class="inventory-basic-fields">
            <label>{{ editor==='category'?'分类名称':'物品名称' }}<input v-model="form.name" required :maxlength="editor==='category'?100:200" autocomplete="off" /></label>
            <label v-if="editor==='item'">规格（选填）<input v-model="form.spec" maxlength="200" placeholder="例如 250ml、10mg × 20片" /></label>
          </div>
          <label v-if="editor==='item'">条码（选填）<input v-model="form.barcode" maxlength="64" autocomplete="off" /></label>
          <p v-if="editor==='item'&&!editingItem&&duplicate" class="inventory-duplicate" role="status">{{ duplicate.reason==='barcode'?'已有相同条码的物品':'已有同名物品' }}，可改为补一批或继续另建。<template v-for="item in duplicates" :key="item.id"><button v-if="!item.need_restock" type="button" class="inventory-link inventory-buy" @click="quickChange(item)">将「{{ item.name }} {{ item.spec }}」加入待买</button><button type="button" class="inventory-link" @click="replenish(item)">给「{{ item.name }}{{ item.spec?` · ${item.spec}`:'' }}」补一批</button></template></p>
          <div class="inventory-organize-fields">
            <div v-if="editor==='item'" class="inventory-category-field"><span>物品分类</span><button type="button" :class="uiFinanceButton" aria-label="物品分类" @click="pickerTarget='item'">{{ categoryPath(data.categories,form.category_id) }}<ChevronRight :size="16" /></button></div>
            <label v-if="editor==='category'" class="inventory-parent-field"><span>上级分类</span><select v-model="form.parent_id" aria-label="上级分类" :disabled="hasCategoryChildren"><option value="">一级分类</option><option v-for="c in parentOptions" :key="c.id" :value="c.id">{{ c.name }}</option></select></label>
            <div class="appearance-preview"><ItemAppearance :appearance="form.appearance||defaultAppearance" /><span><strong>外观</strong><small>{{ form.appearance?'自定义外观':'跟随分类' }}</small></span><button :class="uiFinanceButton" type="button" @click="appearanceOpen=true">选择外观</button></div>
          </div>
          <template v-if="editor==='category'">
            <p v-if="editingCategory" :class="uiInventoryHint">用途：{{ kinds[editingCategory.kind] }}。{{ hasCategoryChildren?'含子分类，不能移动到另一分类下。':'上级仅支持相同用途的一级分类。' }}</p>
            <details class="inventory-category-options"><summary><ChevronRight :size="15" aria-hidden="true" />更多选项</summary><label v-if="!form.parent_id">用途<select v-model="form.kind" aria-label="类别" :disabled="!!editingCategory"><option v-for="(name,id) in kinds" :key="id" :value="id">{{ name }}</option></select></label><label>排序<input v-model.number="form.sort_order" type="number" min="0" max="10000" step="1" /></label></details>
            <p v-if="duplicateCategory" :class="uiInventoryHint" role="status">同级已有「{{ duplicateCategory.name }}」{{ duplicateCategory.archived?'（已归档）':'' }}，请确认是否需要另建。</p>
          </template>
        </template>
        <fieldset v-if="editor==='batch'||(editor==='item'&&!editingItem)" class="inventory-stock-fields">
          <legend v-if="editor==='item'">存放与到期</legend>
          <div class="inventory-storage-fields">
            <label>存放位置（选填）<input v-model="form.location" list="inventory-places" maxlength="100" placeholder="如冷藏、厨房、药箱" /><datalist id="inventory-places"><option v-for="location in locations" :key="location" :value="location" /></datalist></label>
            <label>到期日（选填）<input v-model="form.expires_on" type="date" min="1900-01-01" max="9999-12-31" /></label>
          </div>
          <div class="inventory-storage-fields">
            <label>数量（选填）<input v-model.number="form.quantity" type="number" min="0.01" max="1000000" step="any" @invalid="formError='数量应在 0.01 至 1000000 之间，也可留空'" @input="formError=''" /></label>
            <label>单位（选填）<input v-model="form.unit" maxlength="20" placeholder="盒、瓶、袋、片、g、ml" /></label>
            <label>开封日期（选填）<input v-model="form.opened_on" type="date" min="1900-01-01" max="9999-12-31" /></label>
          </div>
          <fieldset><legend>库存状态</legend><div class="inventory-status-options"><label v-for="(label,status) in statusLabels" :key="status"><input v-model="form.status" type="radio" :value="status" name="stock-status" /><span>{{ label }}</span></label></div></fieldset>
        </fieldset>
      </fieldset>
      <p v-if="formError" role="alert" class="inventory-error">{{ formError }}</p>
    </form>
    <template #footer><button :class="uiFinanceButton" :disabled="busy" @click="closeEditor">取消</button><button :aria-busy="busy" form="inventory-editor" :class="uiFinancePrimaryButton" type="submit" :disabled="busy||loading">{{ busy?'保存中…':pending?'确认上次保存':'保存' }}</button></template>
  </AppDialog>
  <InventoryCategoryPicker v-if="pickerTarget" :categories="data.categories" :model-value="pickerTarget==='item'?form.category_id:categoryFilter" :allow-create="pickerTarget==='item'" :empty-label="pickerTarget==='item'?'未分类':tab==='expiry'?'全部分类':'全部物品'" @select="selectCategory" @create="beginCategory" @close="pickerTarget=null" />
  <AppearancePicker v-if="appearanceOpen" :value="form.appearance" :default-appearance="defaultAppearance" @close="appearanceOpen=false" @select="form.appearance=$event;appearanceOpen=false" />
  <AppDialog v-if="discardOpen" title="放弃未保存的修改？" @close="keepEditing"><p>未保存的修改将丢失。</p><template #footer><button :class="uiFinanceButton" @click="keepEditing">继续编辑</button><button :class="uiFinanceButton" @click="discard">放弃修改</button></template></AppDialog>
  <AppDialog v-if="archiveTarget" :title="deleting?'删除分类？':`${archiveTarget.archived?'恢复':'归档'}${'batches' in archiveTarget?'物品':'分类'}？`" :busy="busy" @close="archiveTarget=null">
    <p>「{{ archiveTarget.name }}」</p>
    <p :class="uiInventoryHint">{{ deleting?(deleteBlocked?'仍有物品或子分类引用（含已归档），不能删除。可先归档，或调整引用后再删除。':'删除后无法直接恢复。如果只是暂时不用，建议归档。'):archiveTarget.archived?'恢复后回到常用列表。':'归档后隐藏，记录与引用保留。' }}</p>
    <p v-if="formError" role="alert" class="inventory-error">{{ formError }}</p>
    <template #footer><button :class="uiFinanceButton" :disabled="busy" @click="archiveTarget=null">取消</button><button :aria-busy="busy"  :class="[uiFinanceButton, deleting&&!deleteBlocked?'is-danger':'is-primary']" :disabled="busy||loading||(deleting&&deleteBlocked&&archiveTarget.archived)" @click="deleting?(deleteBlocked?deleting=false:removeCategory()):archive()">{{ deleting?(deleteBlocked?'改为归档…':busy?'删除中…':'确认删除'):`确认${archiveTarget.archived?'恢复':'归档'}` }}</button></template>
  </AppDialog>
</template>
