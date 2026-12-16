// Standalone cold start. Never scan records or read any previous transaction.
'use strict'
const permission = 'personal-ledger:offline-entry:v1'
const form = document.querySelector('form')
const statusLine = document.querySelector('#status')
const kind = document.querySelector('#kind')
const account = document.querySelector('#account')
const category = document.querySelector('#category')
const amount = document.querySelector('#amount')
const remark = document.querySelector('#remark')
let session
let saving = false
let count = 0
let timeout

function valid(grant) {
  return grant?.version === 1 && grant.origin === location.origin &&
    Number.isSafeInteger(grant.userId) && grant.userId > 0 && typeof grant.apiBase === 'string' &&
    grant.apiBase.startsWith('/') && !grant.apiBase.startsWith('//') &&
    grant.expires > Date.now() && typeof grant.nonce === 'string' && !!grant.nonce &&
    localStorage.getItem(permission) === JSON.stringify([grant.nonce, grant.origin, grant.apiBase,
      grant.userId, grant.stamp, grant.expires]) &&
    localStorage.getItem('personal-ledger:restore:v1:' + encodeURIComponent(grant.apiBase + ':' + grant.userId)) === null &&
    localStorage.getItem('personal-ledger:restoration:v1:' + encodeURIComponent(grant.apiBase + ':' + grant.userId)) === grant.notice
}

function lock() {
  clearTimeout(timeout)
  session = null
  form.hidden = true
  form.reset()
  account.replaceChildren()
  category.replaceChildren()
  statusLine.textContent = '离线入口不可用，请联网回主站重新开启。'
}

function check() {
  try { if (valid(session)) return true } catch { /* Storage was revoked. */ }
  lock()
  return false
}

function exactAmount(input) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(input)) return null
  const [whole, fraction = ''] = input.split('.')
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(cents) || cents <= 0 || Math.round((cents / 100) * 100) !== cents ||
    (cents / 100).toFixed(2) !== Number(whole) + '.' + fraction.padEnd(2, '0')) return null
  return cents / 100
}

// Recheck the grant and add (never overwrite) in the same IDB transaction.
function access(entry) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('personal-ledger-transaction-drafts', 1)
    open.onupgradeneeded = () => open.transaction.abort()
    open.onblocked = open.onerror = () => reject(Error('storage'))
    open.onsuccess = () => {
      const db = open.result
      try {
        const tx = db.transaction('records', entry ? 'readwrite' : 'readonly')
        const store = tx.objectStore('records')
        const read = store.get(permission)
        tx.onabort = () => reject(Error('storage'))
        tx.oncomplete = () => resolve(read.result)
        read.onsuccess = () => {
          const grant = read.result
          if (!valid(grant) || entry && JSON.stringify(grant) !== JSON.stringify(session)) {
            lock()
            tx.abort()
            return
          }
          if (entry) store.add(entry, encodeURIComponent(grant.apiBase) + ':' + grant.userId + ':offline:' + entry.key)
        }
      } catch (error) { reject(error) }
      finally { db.close() }
    }
  })
}

function choices(select, rows) {
  select.replaceChildren(new Option('请选择', ''), ...rows.map(row => new Option(row.name, row.id)))
}
function categories() {
  if (check()) choices(category, session.categories.filter(row => row.type === kind.value))
}
kind.addEventListener('change', categories)
form.addEventListener('submit', async event => {
  event.preventDefault()
  if (saving || !check()) return
  const value = exactAmount(amount.value)
  if (!value) {
    statusLine.textContent = '请输入大于零的金额，最多两位小数。'
    amount.focus()
    return
  }
  if (!session.accounts.some(row => row.id === account.value) ||
    !session.categories.some(row => row.type === kind.value && row.id === category.value)) {
    statusLine.textContent = '请选择账户和对应的分类。'
    return
  }
  saving = true
  form.querySelector('fieldset').disabled = true
  try {
    const { origin, apiBase, userId, stamp } = session
    const key = crypto.randomUUID()
    const created = Date.now()
    await access({ version: 1, origin, apiBase, userId, stamp, created, key, review: true,
      state: 'waiting', attempt: 0, deadline: 0, message: '',
      payload: { type: kind.value, amount: value, account_id: account.value, category_id: category.value,
        transaction_date: new Date(created).toISOString(), remark: remark.value.trim(), idempotency_key: key } })
    if (!check()) return
    amount.value = remark.value = ''
    statusLine.textContent = '本次已暂存 ' + (++count) + ' 笔，尚未入账。'
    form.querySelector('fieldset').disabled = false
    amount.focus()
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('personal-ledger:offline-transactions')
      channel.postMessage('changed')
      channel.close()
    }
  } catch {
    if (check() && amount.value) statusLine.textContent = '暂存失败，请检查浏览器存储权限和剩余空间。'
  } finally {
    saving = false
    form.querySelector('fieldset').disabled = false
  }
})

window.addEventListener('storage', () => { if (session) check() })
window.addEventListener('pageshow', event => { if (event.persisted) check() })
window.addEventListener('focus', () => { if (session) check() })
access().then(grant => {
  session = grant
  if (!check()) return
  choices(account, grant.accounts)
  categories()
  timeout = setTimeout(lock, grant.expires - Date.now())
  statusLine.textContent = '可离线暂存收支。'
  form.hidden = false
}).catch(lock)
