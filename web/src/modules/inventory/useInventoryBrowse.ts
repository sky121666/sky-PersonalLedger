import { computed, reactive, ref, watch, type Ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Inventory, InventoryItem } from './api'
import { activeCategories as selectableCategories, browseItems, categoryScope } from './browse'
import { formatLocalDate } from '@/utils/localDate'
import { rowExpiry as itemExpiry, rowLocation } from './itemDisplay'
import { selectExpiryRows } from './expiryRows'

// URL-backed browsing and its filter draft are owned by the inventory module.
export function useInventoryBrowse(data: Ref<Inventory>) {
  const route = useRoute(), router = useRouter()
  function queryField(key: string, fallback = '') {
    return computed({ get: () => typeof route.query[key] === 'string' ? route.query[key] as string : fallback,
      set: (value: string) => { void router.replace({ query: { ...route.query, [key]: value || undefined } }) } })
  }
  const query = queryField('q'), categoryFilter = queryField('category_id'), locationFilter = queryField('location')
  const showArchived = computed({ get: () => route.query.archived === '1', set: (value: boolean) => { void router.replace({ query: { ...route.query, archived: value ? '1' : undefined } }) } })
  const dateFilter = queryField('expiry', 'soon'), today = ref(formatLocalDate())
  const titles = { all: '物品', medicines: '药箱', restock: '待买清单', expiry: '到期清单', categories: '物品分类' }
  const tab = computed(() => {
    const view = route.query.view
    return typeof view === 'string' && Object.keys(titles).includes(view) ? view as keyof typeof titles : 'all'
  })
  const title = computed(() => titles[tab.value])
  const activeCategories = computed(() => selectableCategories(data.value.categories))
  const medicineCount = computed(() => data.value.items.filter(i => !i.archived && lookup(i.category_id)?.kind === 'medicine').length)
  const restockCount = computed(() => data.value.items.filter(i => !i.archived && i.need_restock).length)
  const locations = computed(() => [...new Set(data.value.items.flatMap(i => i.batches.map(b => b.location)).filter(Boolean))].sort())
  const lookup = (id: string | null) => data.value.categories.find(c => c.id === id)
  const scope = computed(() => categoryScope(data.value.categories,categoryFilter.value))
  const visibleItems = computed(() => browseItems(data.value.items,data.value.categories,{ category:categoryFilter.value,location:locationFilter.value,query:query.value,archived:showArchived.value,medicines:tab.value==='medicines',restock:tab.value==='restock' }))
  const expiryRows = computed(() => selectExpiryRows(visibleItems.value, today.value, dateFilter.value))
  const displayRows = computed(() => tab.value==='expiry' ? expiryRows.value : visibleItems.value.map(item => ({item,batch:null,state:''})))
  // Browsing scope stays in the URL; mobile filter changes are only a local draft.
  const currentCategory = computed(() => lookup(categoryFilter.value))
  const rootCategory = computed(() => currentCategory.value?.parent_id ? lookup(currentCategory.value.parent_id) : currentCategory.value)
  const baseCategory = computed(() => rootCategory.value?.id || '')
  const filterCategories = computed(() => activeCategories.value.filter(c => rootCategory.value ? c.parent_id===rootCategory.value.id : !c.parent_id).sort((a,b)=>a.sort_order-b.sort_order||a.name.localeCompare(b.name)))
  const hasFilters = computed(() => data.value.items.length>0 || !!query.value || !!locationFilter.value || scope.value.status==='unavailable')
  const filterCount = computed(() => Number(!!locationFilter.value)+Number(!!currentCategory.value?.parent_id))
  const filterOpen = ref(false), filterTrigger = ref<HTMLElement|null>(null), addTrigger = ref<HTMLElement|null>(null)
  const filterDraft = reactive({category:'',location:''})
  const draftCount = computed(() => {
    const items=browseItems(data.value.items,data.value.categories,{...filterDraft,query:query.value,archived:showArchived.value,medicines:tab.value==='medicines',restock:tab.value==='restock'})
    return tab.value==='expiry' ? selectExpiryRows(items, today.value, dateFilter.value).length : items.length
  })
  function openFilters(event: MouseEvent) {
    filterTrigger.value=event.currentTarget as HTMLElement
    Object.assign(filterDraft,{category:categoryFilter.value,location:locationFilter.value});filterOpen.value=true
  }
  function resetFilterDraft() {Object.assign(filterDraft,{category:baseCategory.value,location:''})}
  async function applyFilters() {
    await router.push({query:{...route.query,category_id:filterDraft.category||undefined,location:filterDraft.location||undefined}})
    filterOpen.value=false
  }
  watch(()=>route.fullPath,()=>{filterOpen.value=false})
  const rowExpiry = (item: InventoryItem) => itemExpiry(item, today.value)

  return {
    medicineCount, restockCount, query, categoryFilter, locationFilter, showArchived, dateFilter, today, tab, title,
    activeCategories, locations, lookup, scope, visibleItems, expiryRows, displayRows, currentCategory,
    rootCategory, baseCategory, filterCategories, hasFilters, filterCount, filterOpen,
    filterTrigger, addTrigger, filterDraft, draftCount, openFilters, resetFilterDraft,
    applyFilters, rowExpiry, rowLocation,
  }
}
