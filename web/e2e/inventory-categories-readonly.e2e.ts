import { test, expect, type Page } from '@playwright/test'
import { installBuiltAssets } from './builtAssets'
import type { Inventory, ItemCategory } from '../src/modules/inventory/index'

// Exercise the real Web UI on the single dev server; every API request is
// intercepted. Persistent CRUD, authorization and backup contracts are tested
// against real SQLite in the existing Go test fixtures.
async function fixture(page: Page) {
  await installBuiltAssets(page)
  const category = (id: string, name: string, rest: Partial<ItemCategory> = {}): ItemCategory =>
    ({id,name,parent_id:null,kind:'food',appearance:null,sort_order:0,version:1,archived:false,...rest})
  const state: Inventory = { categories: [category('parent','食品'),category('child','奶制品',{parent_id:'parent'}),category('unused','旅行用品',{kind:'other'}),category('used','旧用品',{kind:'daily'})], items: [{id:'item',name:'旧毛巾',spec:'',category_id:'used',appearance:null,archived:true,version:1,batches:[],barcode: '', need_restock: false, created_at:'2026-10-27T00:00:00Z',updated_at:'2026-10-27T00:00:00Z'}] }
  const controls = { failDelete: false, failUpdate: false, deletes: 0, errors: [] as string[] }
  page.on('pageerror', error => controls.errors.push(error.message))
  await page.route('https://api.iconify.design/**',route=>route.abort())
  await page.route('**/api/v1/**', async route => {
    const request = route.request(), method=request.method(), path=new URL(request.url()).pathname.replace('/api/v1','')
    let data: unknown = []
    if(path==='/auth/refresh') data={access_token:'category-test-only',expires_in:3600}
    else if(path==='/inventory' && method==='GET') data=state
    else if(path.startsWith('/inventory/categories') && method!=='GET') {
      const body=request.postDataJSON(), id=path.split('/').pop()
      if(method==='POST') {const c=category(`new-${state.categories.length}`,body.name,body);state.categories.push(c);data=c}
      else if(method==='PUT') {
        if(controls.failUpdate) {controls.failUpdate=false;return route.fulfill({status:409,json:{message:'数据已变更，请刷新后重新操作'}})}
        const index=state.categories.findIndex(c=>c.id===id);state.categories[index]={...state.categories[index]!,...body,version:body.version+1};data=state.categories[index]
      } else if(method==='DELETE') {
        controls.deletes++
        if(controls.failDelete) {controls.failDelete=false;return route.fulfill({status:503,json:{message:'删除失败，请重试'}})}
        state.categories=state.categories.filter(c=>c.id!==id);data=null
      } else throw new Error(`Unexpected method ${method}`)
    } else if(method!=='GET') throw new Error(`Unexpected mutation ${path}`)
    else if(path==='/auth/status') data={initialized:true}
    else if(path==='/auth/profile') data={id:902,username:'Category demo',created_at:'2026-10-27T00:00:00Z'}
    else if(['/accounts','/categories'].includes(path)) data={list:[]}
    await route.fulfill({json:{code:0,data}})
  })
  await page.goto('/#/inventory?view=categories')
  await expect(page.getByRole('button',{name:'添加分类',exact:true})).toBeEnabled()
  return controls
}
for(const width of [320,390,1440]) {
  test(`category CRUD search cancel and retry ${width}`,async({page},info)=>{
    await page.setViewportSize({width,height:900})
    const controls=await fixture(page)
    const search=page.getByRole('searchbox',{name:'搜索分类'})
    await search.fill('奶制品')
    await expect(page.getByRole('button',{name:'编辑分类 奶制品',exact:true})).toBeVisible()
    await expect(page.getByRole('button',{name:'编辑分类 旅行用品',exact:true})).toHaveCount(0)
    await search.fill('不存在')
    await expect(page.getByRole('heading',{name:'没有匹配的分类'})).toBeVisible()
    await page.getByRole('button',{name:'清除搜索'}).click()
    await page.getByRole('button',{name:'添加分类',exact:true}).click()
    let dialog=page.getByRole('dialog',{name:'添加分类',exact:true})
    await expect(dialog.getByLabel('分类名称')).toBeFocused()
    await dialog.getByLabel('分类名称').fill('手工工具')
    await dialog.getByText('更多选项',{exact:true}).click()
    await dialog.getByLabel('类别',{exact:true}).selectOption('durable')
    await dialog.getByRole('button',{name:'选择外观',exact:true}).click()
    const appearance=page.getByRole('dialog',{name:'选择外观',exact:true})
    await appearance.getByRole('button',{name:'Emoji',exact:true}).click()
    await appearance.getByRole('button',{name:'选择 🧰',exact:true}).click()
    await appearance.getByRole('button',{name:'使用此外观',exact:true}).click()
    await expect(dialog).toContainText('自定义外观')
    await dialog.getByRole('button',{name:'保存',exact:true}).click()
    await expect(dialog).toHaveCount(0)
    await page.getByRole('button',{name:'编辑分类 手工工具',exact:true}).click()
    dialog=page.getByRole('dialog',{name:'编辑分类',exact:true})
    await dialog.getByRole('button',{name:'选择外观',exact:true}).click()
    await appearance.getByRole('button',{name:'恢复默认',exact:true}).click()
    await appearance.getByRole('button',{name:'使用此外观',exact:true}).click()
    await expect(dialog).toContainText('跟随分类')
    await dialog.getByLabel('分类名称').fill('修理工具')
    await dialog.getByRole('button',{name:'保存',exact:true}).click()
    await expect(dialog).toHaveCount(0)
    await page.reload()
    const edit=page.getByRole('button',{name:'编辑分类 修理工具',exact:true})
    await expect(edit).toBeVisible()
    await page.screenshot({animations:'disabled',path:info.outputPath(`categories-${width}.png`)})
    await page.getByRole('button',{name:'分类操作 修理工具',exact:true}).click()
    await expect(page.getByRole('menu',{name:'分类操作 修理工具',exact:true})).toHaveCSS('opacity','1')
    await page.screenshot({animations:'disabled',path:info.outputPath(`category-menu-${width}.png`)})
    await page.getByRole('menu',{name:'分类操作 修理工具',exact:true}).getByRole('menuitem',{name:'删除',exact:true}).click()
    dialog=page.getByRole('dialog',{name:'删除分类？',exact:true})
    await dialog.getByRole('button',{name:'取消',exact:true}).click()
    expect(controls.deletes).toBe(0)
    await expect(edit).toBeVisible()
    await page.getByRole('button',{name:'分类操作 修理工具',exact:true}).click()
    await page.getByRole('menu',{name:'分类操作 修理工具',exact:true}).getByRole('menuitem',{name:'删除',exact:true}).click()
    controls.failDelete=true
    await dialog.getByRole('button',{name:'确认删除',exact:true}).click()
    await expect(dialog.getByRole('alert')).toContainText('删除失败')
    await page.screenshot({animations:'disabled',path:info.outputPath(`delete-retry-${width}.png`)})
    await dialog.getByRole('button',{name:'确认删除',exact:true}).click()
    await expect(dialog).toHaveCount(0)
    await page.reload()
    await expect(edit).toHaveCount(0)
    expect(controls.deletes).toBe(2)
    expect(controls.errors).toEqual([])
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  })
  test(`category reference protection archive recovery and edit conflict ${width}`,async({page},info)=>{
    await page.setViewportSize({width,height:900})
    const controls=await fixture(page)
    for(const name of ['食品','旧用品']) {
      await page.getByRole('button',{name:`分类操作 ${name}`,exact:true}).click()
      await page.getByRole('menu',{name:`分类操作 ${name}`,exact:true}).getByRole('menuitem',{name:'删除',exact:true}).click()
      const dialog=page.getByRole('dialog',{name:'删除分类？',exact:true})
      await expect(dialog).toContainText('不能删除')
      await expect(dialog.getByRole('button',{name:'确认删除',exact:true})).toHaveCount(0)
      await dialog.getByRole('button',{name:'取消',exact:true}).click()
    }
    expect(controls.deletes).toBe(0)
    await page.getByRole('button',{name:'编辑分类 旅行用品',exact:true}).click()
    let dialog=page.getByRole('dialog',{name:'编辑分类',exact:true})
    await dialog.getByLabel('分类名称').fill('露营用品')
    controls.failUpdate=true
    await dialog.getByRole('button',{name:'保存',exact:true}).click()
    await expect(dialog.getByRole('alert')).toContainText('数据已变更')
    await expect(dialog.getByLabel('分类名称')).toHaveValue('露营用品')
    await dialog.getByRole('button',{name:'取消',exact:true}).click()
    await page.getByRole('button',{name:'放弃修改',exact:true}).click()
    await page.getByRole('button',{name:'分类操作 旅行用品',exact:true}).click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button',{name:'分类操作 旅行用品',exact:true})).toBeFocused()
    await page.getByRole('button',{name:'分类操作 旅行用品',exact:true}).click()
    await page.getByRole('menu',{name:'分类操作 旅行用品',exact:true}).getByRole('menuitem',{name:'归档',exact:true}).click()
    await page.getByRole('button',{name:'确认归档',exact:true}).click()
    await page.getByLabel('已归档',{exact:true}).check()
    await expect(page.getByRole('button',{name:'编辑分类 旅行用品',exact:true})).toBeVisible()
    await page.getByRole('button',{name:'分类操作 旅行用品',exact:true}).click()
    await page.getByRole('menu',{name:'分类操作 旅行用品',exact:true}).getByRole('menuitem',{name:'恢复',exact:true}).click()
    await page.getByRole('button',{name:'确认恢复',exact:true}).click()
    await expect(page.getByRole('heading',{name:'没有归档分类'})).toBeVisible()
    await page.getByLabel('已归档',{exact:true}).uncheck()
    await page.evaluate(()=>document.documentElement.classList.add('dark'))
    await page.getByRole('button',{name:'分类操作 食品',exact:true}).click()
    await page.getByRole('menu',{name:'分类操作 食品',exact:true}).getByRole('menuitem',{name:'删除',exact:true}).click()
    dialog=page.getByRole('dialog',{name:'删除分类？',exact:true})
    await expect(dialog).toBeInViewport({ratio:1})
    await page.screenshot({animations:'disabled',path:info.outputPath(`protected-dark-${width}.png`)})
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
    expect(controls.errors).toEqual([])
  })
}
