import { describe, expect, it } from 'vitest'
import type { InventoryItem, ItemCategory, StockBatch } from './api'
import { activeCategories, browseItems, categoryPath, categoryScope } from './browse'
import { expiryState, stockSummary } from './domain'
const c = (id: string, parent_id: string|null = null, archived = false): ItemCategory => ({id,name:id,parent_id,archived,kind:'food',appearance:null,sort_order:0,version:1})
const categories = [c('食品'),c('蔬菜','食品'),c('水果','食品'),c('已归档','食品',true),c('旧分类',null,true),c('旧子类','旧分类')]
const b = (location: string, status: StockBatch['status'], expires_on: string): StockBatch => ({id:location,item_id:'tomato',location,status,expires_on,quantity: null, unit: '', opened_on: '', confirmed_on:'',version:1})
const item = (id: string, category_id: string|null): InventoryItem => ({id,category_id,name:id,spec:'',archived:false,appearance:null,version:1,barcode: '', need_restock: false, created_at:'',updated_at:'',batches:[b('冷藏','none',''),b('冷冻','have','2020-01-01')]})
const items = [item('tomato','蔬菜'),item('apple','水果'),item('rice','食品'),item('old','已归档'),item('unclassified',null)]
const options = {category:'',location:'',query:'',archived:false,medicines:false}
describe('物品浏览范围',()=>{
  it('父级包括直属与子级，历史归档分类物品不会消失；叶级不包含兄弟',()=>{
    expect(browseItems(items,categories,{...options,category:'食品'}).map(i=>i.id)).toEqual(['tomato','apple','rice','old'])
    expect(browseItems(items,categories,{...options,category:'蔬菜'}).map(i=>i.id)).toEqual(['tomato'])
  })
  it('失效分类不同于全部，不偷偷扩大筛选',()=>{
    expect(categoryScope(categories,'missing').status).toBe('unavailable')
    expect(browseItems(items,categories,{...options,category:'missing'})).toEqual([])
    expect(browseItems(items,categories,options)).toHaveLength(5)
  })
  it('位置限制状态与到期提示，同时不改写原批次',()=>{
    const result = browseItems(items,categories,{...options,category:'蔬菜',location:'冷藏'})
    expect(result).toHaveLength(1)
    expect(stockSummary(result[0]!)).toBe('none')
    expect(result[0]!.batches.map(b=>expiryState(b.expires_on,'2026-10-27'))).toEqual(['undated'])
    expect(items[0]!.batches).toHaveLength(2)
    expect(stockSummary(items[0]!)).toBe('have')
    expect(browseItems(items,categories,{...options,location:'不存在'})).toEqual([])
  })
  it('归档父级不可新选，历史路径仍可解释',()=>{
    expect(activeCategories(categories).map(c=>c.id)).toEqual(['食品','蔬菜','水果'])
    expect(categoryPath(categories,'旧子类')).toBe('旧分类 / 旧子类')
    expect(categoryPath(categories,null)).toBe('未分类')
  })
  it('待买清单跨分类，排除已归档，可与药箱筛选组合',()=>{
    const meds = [{ ...c('药品'), kind: 'medicine' as const }]
    const list = [item('a','药品'), item('b',null), item('c','药品'), item('d','药品')]
      .map(i => ({ ...i, need_restock: i.id !== 'c', archived: i.id === 'd' }))
    expect(browseItems(list,meds,{...options,restock:true}).map(i=>i.id)).toEqual(['a','b'])
    expect(browseItems(list,meds,{...options,restock:true,medicines:true}).map(i=>i.id)).toEqual(['a'])
  })
  it('药箱视图覆盖多个药品根，未分类不会被误认作药品',()=>{
    const meds=[{...c('药箱'),kind:'medicine' as const},{...c('旅行药品'),kind:'medicine' as const}]
    expect(browseItems([item('a','药箱'),item('b','旅行药品'),item('c',null)],meds,{...options,medicines:true}).map(i=>i.id)).toEqual(['a','b'])
  })
})

it('按条码片段搜索，保留前导零', () => {
  const milk = { ...item('milk', null), barcode: '0012345' }
  expect(browseItems([...items, milk], categories, { ...options, query: ' 0012 ' })).toEqual([milk])
})
