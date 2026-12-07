import { expect, it } from 'vitest'
import { clearPending, pendingKey, readPending, writePending, type PendingInventory } from './pending'
function storage() { const values=new Map<string,string>(); return {getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v)},removeItem:(k:string)=>{values.delete(k)}} as Storage }
const pending: PendingInventory={version:1,kind:'batch',requestId:'12345678-1234-4234-9234-123456789abc',itemId:'item1',body:{location:'冷藏',status:'have',expires_on:'2026-11-01'}}
it('未确认的原请求不会被改值重试替换，用户间隔离',()=>{
 const s=storage();writePending(s,'user1',pending)
 expect(()=>writePending(s,'user1',{...pending,body:{...pending.body,location:'冷冻'}})).toThrow('未确认')
 expect(readPending(s,'user1')).toEqual(pending)
 expect(readPending(s,'user2')).toBeNull()
 clearPending(s,'user1'); expect(readPending(s,'user1')).toBeNull()
})
it('损坏的确认记录不能被新建操作静默覆盖',()=>{
 const s=storage();s.setItem(pendingKey('user1'),'{}')
 expect(()=>writePending(s,'user1',pending)).toThrow('无法读取')
 expect(s.getItem(pendingKey('user1'))).toBe('{}')
})
it('分类待确认请求携带物品草稿，同账号恢复，其他账号不可见',()=>{
 const s=storage()
 const record: PendingInventory={version:1,kind:'category',requestId:pending.requestId,body:{name:'早餐',parent_id:null,kind:'food',appearance:null,sort_order:0},draft:{editing:null,item:{name:'牛奶',spec:'250ml',category_id:null,appearance:null},batch:{location:'冷藏',status:'have',expires_on:'2026-11-01'}}}
 writePending(s,'owner',record)
 expect(readPending(s,'owner')).toEqual(record)
 expect(readPending(s,'other')).toBeNull()
 clearPending(s,'owner');expect(readPending(s,'owner')).toBeNull()
})
