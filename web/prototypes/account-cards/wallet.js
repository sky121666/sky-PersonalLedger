/* Final B concept. All states are in-memory fixtures; no network or storage. */
(() => {
  const oldRender = render;
  const allowed = ['normal', 'initial-error', 'more-error', 'empty', 'overpayment', 'slow'];
  let scenario = allowed.includes(params.get('state')) ? params.get('state') : 'normal';
  if (accounts.some(a => a.id === params.get('account'))) selected = params.get('account');
  let scope = '', generation = 0, phase = 'loading', visibleRows = 0, moreFailed = false, failedMoreOnce = false;
  let summaryExpanded = false, searchText = '', requestedFocus = false;
  let failureAccount = selected, restoreLoadFocus = false;
  const openedRows = new Set();
  const money = cents => (Math.abs(cents) / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rawBalance = a => scenario === 'overpayment' && a.id === 'credit' ? -32000 : Math.round(Number(a.balance.replaceAll(',', '')) * 100);
  const balanceLabel = a => a.managed ? rawBalance(a) < 0 ? '溢缴款' : '当前欠款' : '当前余额';
  const displayBalance = a => `${!a.managed && rawBalance(a) < 0 ? '−' : ''}${money(rawBalance(a))}`;
  // created_at-oriented balance snapshots; deliberately separate from expense statistics.
  const fixtures = {
    bank: [
      ['meal','晚餐','今天','18:42',2474850,2468050,'支出',''],
      ['bag','家庭采购','今天','16:20',2487530,2474850,'支出',''],
      ['transfer','工资入账','昨天','09:00',1207530,2487530,'收入',''],
      ['transfer','转入旅行储蓄','昨天','08:30',1267530,1207530,'转出','转账不计入消费支出。'],
      ['train','地铁出行','10月27日','08:15',1268130,1267530,'支出',''],
      ['refresh','撤回重复记账','10月26日','19:35',1261330,1268130,'撤销','原交易已撤回，此处保留余额变化记录。'],
      ['bag','日用品','10月26日','18:20',1266330,1261330,'支出',''],
      ['transfer','账户调整','10月25日','12:00',1200000,1266330,'调整','演示账户的余额调整记录。']
    ],
    credit: [
      ['meal','家庭聚餐','今天','19:24',406200,428000,'消费',''],
      ['transfer','信用卡还款','昨天','12:30',556200,406200,'还款','分期还款关联凭证；不在流水中直接修改。','receipt'],
      ['bag','家电分期','10月27日','09:30',527600,556200,'分期','本金与利息在负债管理中分别查看。','receipt'],
      ['bag','超市采购','10月26日','14:10',515000,527600,'消费',''],
      ['refresh','撤销重复消费','10月25日','20:30',520000,515000,'撤销','保留已撤销消费的余额变化。']
    ],
    travel: [['transfer','定期存入','今天','09:20',1200000,1280000,'转入',''],['transfer','储蓄转入','10月15日','08:00',1100000,1200000,'转入',''],['train','出行预订','10月12日','10:30',1126000,1100000,'支出','']],
    cash: [['meal','早餐','今天','08:20',87200,86000,'支出',''],['bag','蔬菜','昨天','17:40',89000,87200,'支出',''],['transfer','零钱存入','10月25日','12:10',79000,89000,'转入','']]
  };
  function records(id) {
    if (scenario === 'empty') return [];
    if (scenario === 'overpayment' && id === 'credit') return [
      ['transfer','信用卡还款','今天','12:30',18000,-32000,'还款','本次还款后形成溢缴款。','receipt'],
      ['bag','家庭采购','昨天','16:20',0,18000,'消费','']
    ];
    return fixtures[id] || [];
  }
  const stateLabel = document.createElement('label');
  stateLabel.className = 'wallet-demo-label';
  stateLabel.innerHTML = `演示状态<select id="wallet-scenario" aria-label="原型流水状态">${[['normal','正常'],['initial-error','加载失败'],['more-error','加载更多失败'],['empty','暂无流水'],['overpayment','信用卡溢缴'],['slow','慢响应切换']].map(([v,t])=>`<option value="${v}">${t}</option>`).join('')}</select>`;
  document.querySelector('.lab-controls').append(stateLabel);
  const picker = document.createElement('dialog');
  picker.id = 'wallet-picker'; picker.setAttribute('aria-labelledby','wallet-picker-title');
  picker.innerHTML = `<header class="dialog-head"><h2 id="wallet-picker-title">选择账户</h2><button class="close" data-close aria-label="关闭账户选择">${icon('close')}</button></header><div class="dialog-body"><input class="wallet-search" type="search" aria-label="搜索账户" placeholder="搜索账户名称或类型"><div id="wallet-picker-list"></div></div>`;
  document.body.append(picker);
  picker.addEventListener('click', e => { if(e.target === picker) picker.close(); });
  picker.addEventListener('keydown', e => { if(e.key === 'Escape'){e.preventDefault();e.stopPropagation();picker.close()} });
  picker.addEventListener('close', () => requestAnimationFrame(() => document.querySelector('[data-wallet-picker]')?.focus({preventScroll:true})));
  picker.querySelector('input').addEventListener('input', e => { searchText=e.target.value; drawPicker(); });
  stateLabel.querySelector('select').addEventListener('change', e => {
    scenario=e.target.value; if(scenario==='overpayment') selected='credit'; failureAccount=selected; scope=''; render();
  });
  function current(){return accounts.find(a=>a.id===selected) || accounts[0]}
  function updateStateURL(){const q=new URLSearchParams(location.search);q.set('account',selected);q.set('state',scenario);history.replaceState(null,'',location.pathname+'?'+q)}
  function pickerRows(items) {
    return items.map(a=>`<button class="wallet-item" data-wallet-select="${a.id}" aria-pressed="${selected===a.id}">${icon(a.icon)}<span class="wallet-item-copy"><strong>${esc(a.name)}</strong><small>${a.managed?balanceLabel(a)+' ':''}¥${displayBalance(a)}</small></span>${selected===a.id?icon('check','selected-mark'):''}</button>`).join('');
  }
  function drawPicker(){const q=searchText.trim().toLocaleLowerCase();const matches=accounts.filter(a=>(a.name+' '+a.type).toLocaleLowerCase().includes(q));document.getElementById('wallet-picker-list').innerHTML=matches.length?pickerRows(matches):'<p class="wallet-picker-empty">没有匹配的账户，试试其他名称。</p>'}
  function selectedCard(a) {
    return `<div class="stage wallet-surface" style="--accent:${a.color}"><div class="face"><div class="card-head">${icon(a.icon)}<div class="wallet-identity"><button class="wallet-account-name" data-wallet-picker aria-label="切换账户，当前${esc(a.name)}" aria-haspopup="dialog"><span>${esc(a.name)}</span>${icon('right')}</button><p>${a.type}</p></div></div><div class="chip-row" aria-hidden="true">${chip(a)}</div><div class="card-balance"><small>${balanceLabel(a)}</small><strong><span>¥</span>${displayBalance(a)}</strong></div><div class="shine" aria-hidden="true"></div></div>${more(a)}${plan(a)}</div>`;
  }
  function mount() {
    const a=current();if(!a){document.getElementById('stage').innerHTML='<div class="wallet-no-accounts">暂无演示账户，可用顶部重置按钮恢复。</div>';return}
    selected=a.id; updateStateURL();
    const totals=accounts.reduce((v,n)=>{const c=rawBalance(n);if(n.managed){v[c>=0?1:0]+=Math.abs(c)}else{v[c>=0?0:1]+=Math.abs(c)}return v},[0,0]);
    document.querySelectorAll('.summary strong').forEach((el,i)=>{const n=[totals[0]-totals[1],...totals][i];el.textContent=(n<0?'−':'')+'¥'+money(n)});
    const summary=document.querySelector('.summary');summary.classList.toggle('expanded',summaryExpanded);
    summary.insertAdjacentHTML('beforeend',`<button class="summary-toggle" data-wallet-summary aria-expanded="${summaryExpanded}">${summaryExpanded?'收起':'资产详情'}${icon('right')}</button>`);
    const key=selected+'|'+scenario;
    if(scope!==key){scope=key;phase='loading';visibleRows=0;moreFailed=false;failedMoreOnce=false;restoreLoadFocus=false;openedRows.clear();startLoad(false)}
    document.getElementById('stage').innerHTML=`<div class="wallet-layout"><aside class="wallet-side" aria-label="账户选择">${selectedCard(a)}<div class="wallet-accounts"><div class="wallet-accounts-head"><span>账户</span><small>${accounts.length} 个</small></div>${pickerRows(accounts)}</div></aside><section class="wallet-ledger" aria-label="${esc(a.name)}账户流水" data-account="${a.id}"><header class="wallet-ledger-head"><h2 tabindex="-1">最近流水</h2><span>余额变动</span></header><div class="wallet-log-body" id="wallet-log-body"></div><div class="wallet-load-footer" id="wallet-load-footer"></div><span class="wallet-sr" id="wallet-status" role="status" aria-live="polite"></span></section></div>`;
    drawLedger();bindTilt();
    if(requestedFocus){requestedFocus=false;requestAnimationFrame(()=>{const target=phone||document.getElementById('app').clientWidth<=700?document.querySelector('[data-wallet-picker]'):document.querySelector(`.wallet-accounts [data-wallet-select="${selected}"]`);target?.focus({preventScroll:true})})}
  }
  function startLoad(retry, more=false) {
    const token=++generation, account=selected, requestedScenario=scenario;
    phase=more?'more-loading':'loading';moreFailed=false;
    if(!more)visibleRows=0;
    const delay=scenario==='slow'?(account==='bank'?1050:280):420;
    setTimeout(()=>{
      if(token!==generation||account!==selected||variant!=='b'||requestedScenario!==scenario)return;
      if(!retry&&!more&&scenario==='initial-error'&&account===failureAccount)phase='error';
      else if(more&&scenario==='more-error'&&!failedMoreOnce){phase='ready';moreFailed=true;failedMoreOnce=true}
      else {phase='ready';visibleRows=more?visibleRows+4:4}
      drawLedger();
      if(restoreLoadFocus){restoreLoadFocus=false;if(document.activeElement===document.body){const target=document.querySelector('[data-wallet-more]')||document.querySelector('.wallet-ledger-head h2');target?.focus({preventScroll:true})}}
    },delay);
  }
  function rowMarkup(r,i,a) {
    const [kind,title,date,time,before,after,event,note,receipt]=r,delta=after-before;
    const action=before<=0&&after<=0?(delta<0?'溢缴增加':'溢缴减少'):(delta>0?'欠款增加':'欠款减少');
    const tone=a.managed?(delta>0?'increase':'decrease'):(event==='收入'?'decrease':'');
    const afterLabel=a.managed?(after<0?'溢缴':'欠款'):'余额';
    // Crossing zero includes prepaid funds, so do not call the whole payment a reduction of debt owed.
    const amount=a.managed?`${before*after<0?event:action} ¥${money(delta)}`:`${delta>=0?'+':'−'}${money(delta)}`;
    const rowId=`${a.id}-${i}`;
    return `<details class="wallet-log" data-log="${rowId}" ${openedRows.has(rowId)?'open':''}><summary><span class="wallet-log-icon">${icon(kind)}</span><span class="wallet-log-text"><strong>${esc(title)}</strong><small>${time} · ${event}</small></span><span class="wallet-log-money ${tone}"><strong>${amount}</strong><small>${afterLabel} ¥${!a.managed&&after<0?'−':''}${money(after)}</small></span></summary><div class="wallet-log-detail"><dl><dt>变动前${a.managed?(before<0?'溢缴':'欠款'):'余额'}</dt><dd>¥${!a.managed&&before<0?'−':''}${money(before)}</dd><dt>变动后${afterLabel}</dt><dd>¥${!a.managed&&after<0?'−':''}${money(after)}</dd><dt>记录时间</dt><dd>${date} ${time}</dd></dl>${note?`<p>${esc(note)}</p>`:''}${receipt?`<button data-wallet-receipt>查看关联凭证 ${icon('right')}</button>`:''}</div></details>`;
  }
  function drawLedger() {
    if(variant!=='b')return;
    const body=document.getElementById('wallet-log-body'),foot=document.getElementById('wallet-load-footer'),status=document.getElementById('wallet-status');
    if(!body||!current())return;
    const a=current(),all=records(a.id);document.querySelector('.wallet-ledger').setAttribute('aria-busy',String(phase==='loading'||phase==='more-loading'));
    body.classList.remove('wallet-arrive');
    if(phase==='loading'){
      body.innerHTML=`<div class="wallet-skeleton" aria-hidden="true">${[0,1,2,3].map(()=>'<div class="wallet-skeleton-row"><i></i><span><b></b><b></b></span><em></em></div>').join('')}</div>`;foot.innerHTML='<p>正在加载流水…</p>';status.textContent=`正在加载${a.name}的流水`;return;
    }
    if(phase==='error'){
      body.innerHTML=`<div class="wallet-state" role="alert">${icon('refresh')}<h3>流水暂时未能加载</h3><p>账户和余额仍可查看。请重试，或切换其他账户。</p><button data-wallet-retry>重新加载</button></div>`;foot.innerHTML='';status.textContent='';return;
    }
    if(!all.length){body.innerHTML=`<div class="wallet-state">${icon('list')}<h3>还没有流水</h3><p>这个账户产生余额变动后，会显示在这里。</p></div>`;foot.innerHTML='';status.textContent=`${a.name}暂无流水`;return}
    let date='';body.innerHTML=all.slice(0,visibleRows).map((r,i)=>{const heading=r[2]!==date?`<div class="wallet-date">${r[2]}</div>`:'';date=r[2];return heading+rowMarkup(r,i,a)}).join('');
    body.classList.add('wallet-arrive');
    if(moreFailed)foot.innerHTML='<p class="page-error" role="alert">更多流水加载失败，已显示的记录仍保留。</p><button data-wallet-more>重试加载更多</button>';
    else if(phase==='more-loading')foot.innerHTML='<button disabled>正在加载…</button>';
    else if(visibleRows<all.length)foot.innerHTML='<button data-wallet-more>加载更多流水</button>';
    else foot.innerHTML=`<p>已显示全部 ${all.length} 条流水</p>`;
    status.textContent=`${a.name}，已显示${Math.min(visibleRows,all.length)}条流水`;
  }
  render = function() {
    if(variant==='b') document.querySelectorAll('.wallet-log').forEach(el=>{if(el.open)openedRows.add(el.dataset.log);else openedRows.delete(el.dataset.log)});
    document.querySelector('.summary-toggle')?.remove();
    document.getElementById('app').classList.toggle('wallet-final',variant==='b');
    stateLabel.hidden=variant!=='b';stateLabel.style.display=variant==='b'?'':'none';
    stateLabel.querySelector('select').value=scenario;
    if(variant!=='b'){generation++;scope='';document.querySelector('.summary').classList.remove('expanded')}
    oldRender();
    if(variant==='b'){
      document.getElementById('note').innerHTML='<strong class="recommend">B · 账户与流水联动</strong><span>卡面名称可切换账户。顶部“演示状态”可体验加载失败、空记录、信用卡溢缴和慢响应；全部使用合成数据。</span>';
      mount();
    }
  };
  document.addEventListener('click',e=>{
    if(variant!=='b')return;
    const b=e.target.closest('button');if(!b)return;
    if(b.hasAttribute('data-wallet-picker')){searchText='';picker.querySelector('input').value='';drawPicker();picker.showModal();const target=phone||document.getElementById('app').clientWidth<=700?picker.querySelector(`[data-wallet-select="${selected}"]`):picker.querySelector('input');target?.focus({preventScroll:true})}
    else if(b.dataset.walletSelect){selected=b.dataset.walletSelect;requestedFocus=true;if(picker.open)picker.close();render()}
    else if(b.hasAttribute('data-wallet-summary')){summaryExpanded=!summaryExpanded;const s=document.querySelector('.summary');s.classList.toggle('expanded',summaryExpanded);b.setAttribute('aria-expanded',String(summaryExpanded));b.innerHTML=(summaryExpanded?'收起':'资产详情')+icon('right')}
    else if(b.hasAttribute('data-wallet-retry')){restoreLoadFocus=true;startLoad(true);drawLedger()}
    else if(b.hasAttribute('data-wallet-more')){restoreLoadFocus=true;startLoad(true,true);drawLedger()}
    else if(b.hasAttribute('data-wallet-receipt')){document.getElementById('detail-title').textContent='关联凭证';document.getElementById('detail-body').innerHTML='<p class="dialog-subtitle">信用卡还款 · 演示凭证</p><div class="plan-row"><strong>操作类型</strong><span>还款</span></div><p class="archive-note">正式接入后在负债管理查看本息分配与撤销。此原型不执行还款或修改记录。</p>';document.getElementById('detail').showModal()}
    else if(b.id==='reset'){scenario='normal';scope='';summaryExpanded=false;render()}
  });
  document.addEventListener('toggle',e=>{if(variant==='b'&&e.target.matches?.('.wallet-log')&&e.target.isConnected){if(e.target.open)openedRows.add(e.target.dataset.log);else openedRows.delete(e.target.dataset.log)}},true);
  window.addEventListener('popstate',()=>{const q=new URLSearchParams(location.search);selected=accounts.some(a=>a.id===q.get('account'))?q.get('account'):accounts[0]?.id;scenario=allowed.includes(q.get('state'))?q.get('state'):'normal';scope='';render()});
  render();
})();
