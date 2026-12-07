import type { BatchInput, CategoryInput, ItemInput } from './api'
export type InventoryItemDraft = { item: ItemInput; batch: BatchInput; editing: {id:string;version:number;archived:boolean}|null }
export type PendingInventory =
  | { version: 1; kind: 'item'; requestId: string; body: ItemInput & {batch: BatchInput} }
  | { version: 1; kind: 'batch'; requestId: string; itemId: string; body: BatchInput }
  | { version: 1; kind: 'category'; requestId: string; body: CategoryInput; draft?: InventoryItemDraft }
export function pendingKey(owner: string): string { return `personal-ledger:inventory-pending:v1:${encodeURIComponent(owner)}` }
export function readPending(storage: Storage, owner: string): PendingInventory | null {
  const raw=storage.getItem(pendingKey(owner)); if(raw===null) return null
  const x=JSON.parse(raw)
  if(x?.version!==1 || !['item','batch','category'].includes(x.kind) || typeof x.requestId!=='string' || !/^[a-f\d-]{36}$/i.test(x.requestId) || !x.body || typeof x.body!=='object' || Array.isArray(x.body) || (x.kind==='batch' && typeof x.itemId!=='string')) throw Error('未确认保存记录无法读取，暂不能新建。')
  if(x.kind==='category' && x.draft) {
    const d=x.draft
    if(!d.item || typeof d.item.name!=='string' || typeof d.item.spec!=='string' || !d.batch || typeof d.batch.location!=='string' || typeof d.batch.expires_on!=='string' || !['have','low','none','unknown'].includes(d.batch.status) || (d.editing && (typeof d.editing.id!=='string' || !Number.isInteger(d.editing.version) || typeof d.editing.archived!=='boolean'))) throw Error('物品草稿无法读取，请保留当前页面。')
  }
  return x
}
export function writePending(storage: Storage, owner: string, record: PendingInventory): void {
  const old=readPending(storage,owner)
  if(old && JSON.stringify(old)!==JSON.stringify(record)) throw Error('保存结果未确认，请先重试确认。')
  storage.setItem(pendingKey(owner),JSON.stringify(record))
}
export function clearPending(storage: Storage, owner: string): void { storage.removeItem(pendingKey(owner)) }
