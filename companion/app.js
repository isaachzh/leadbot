const cacheKey = 'lead-crm-companion-v1'
const editFields = ['status', 'followUp', 'notes']
const byId = id => document.getElementById(id)
const dialog = byId('editor')
const form = byId('lead-form')
const activityForm = byId('activity-form')
let filter = ''
let selected = null
let online = false
let busy = false
let fetched = false
let state = readCache()

function readCache() {
  try {
    const saved = JSON.parse(localStorage.getItem(cacheKey))
    if (Array.isArray(saved?.leads) && Array.isArray(saved?.pending)) return saved
  } catch {
    // A missing or unreadable cache is recovered by refreshing the CRM.
  }
  return { leads: [], pending: [] }
}

function saveCache(next) {
  localStorage.setItem(cacheKey, JSON.stringify(next))
  state = next
}

function updateContacts(leads) {
  try {
    saveCache({ leads, pending: state.pending })
  } catch {
    state.leads = leads
  }
  fetched = true
}

function node(tag, text, className) {
  const el = document.createElement(tag)
  if (text !== undefined) el.textContent = text
  if (className) el.className = className
  return el
}

function today() {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(value => String(value).padStart(2, '0')).join('-')
}

function isDue(lead) {
  return lead.followUp && lead.followUp <= today() && !['Won', 'Closed'].includes(lead.status)
}

function pendingFor(id) {
  return state.pending.find(edit => edit.id === id)
}

function currentLead(id) {
  const lead = state.leads.find(lead => lead.id === id)
  return lead && { ...lead, ...pendingFor(id)?.fields }
}

function render() {
  const query = byId('search').value.trim().toLowerCase()
  const shown = state.leads.map(lead => currentLead(lead.id)).filter(lead => {
    const searchable = [lead.name, lead.area, lead.phone, lead.category].join(' ').toLowerCase()
    return searchable.includes(query) && (!filter || (filter === 'due' ? isDue(lead) : lead.status === filter))
  })
  shown.sort((a, b) => Number(Boolean(isDue(b))) - Number(Boolean(isDue(a))) || b.score - a.score || a.name.localeCompare(b.name))
  const cards = shown.map(lead => {
    const item = node('li')
    const card = node('button', undefined, isDue(lead) ? 'card due' : 'card')
    card.type = 'button'
    card.addEventListener('click', () => openLead(lead.id))
    const tier = lead.score >= 70 ? ' high' : lead.score >= 45 ? ' medium' : ''
    card.append(node('strong', lead.name), node('span', 'Score ' + lead.score, 'score' + tier))
    const place = [lead.category, lead.area].filter(Boolean).join(' · ')
    if (place) card.append(node('span', place, 'place'))
    const tags = node('span', undefined, 'tags')
    tags.append(node('span', lead.status, 'tag'))
    if (lead.followUp) tags.append(node('span', 'Follow-up ' + lead.followUp, isDue(lead) ? 'tag late' : 'tag'))
    if (pendingFor(lead.id)) tags.append(node('span', 'Queued on this device', 'tag late'))
    card.append(tags)
    item.append(card)
    return item
  })
  byId('cards').replaceChildren(...cards)
  const missing = byId('missing-edits')
  const missingEdits = state.pending.filter(edit => !state.leads.some(lead => lead.id === edit.id))
  missing.hidden = !missingEdits.length
  missing.replaceChildren(...missingEdits.map(edit => {
    const row = node('div', undefined, 'actions')
    const discard = node('button', 'Discard queued edit')
    discard.type = 'button'
    discard.addEventListener('click', () => discardEdit(edit.id))
    row.append(node('p', edit.name + ' is no longer available.'), discard)
    return row
  }))
  const empty = byId('empty')
  empty.hidden = Boolean(cards.length)
  empty.textContent = state.leads.length ? 'No contacts match your filters.'
    : fetched && online ? 'No contacts yet. Add one in the desktop workspace.'
    : 'No contacts saved on this device. Connect to Lead CRM and refresh.'
}

function status(message) {
  const pending = state.pending.length
  byId('connection').textContent = message + (pending ? ' · ' + pending + ' contact ' + (pending === 1 ? 'edit' : 'edits') + ' queued' : '')
  byId('connection').className = 'connection ' + (online ? 'online' : 'offline')
}

function detail(message = '') { byId('detail-notice').textContent = message }

function setBusy(value) {
  busy = value
  byId('sync').disabled = value
  for (const button of [...form.querySelectorAll('button'), ...activityForm.querySelectorAll('button')]) button.disabled = value
  byId('forget').disabled = value
}

class ResponseError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

async function request(path, method = 'GET', body) {
  const init = { method, signal: AbortSignal.timeout(6500), cache: 'no-store' }
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' }
    init.body = JSON.stringify(body)
  }
  const response = await fetch(path, init)
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null) {
    throw new ResponseError(response.status, data?.error || 'The CRM could not complete the request.')
  }
  return data
}

function fieldChanges(edit, latest) {
  const fields = {}
  const ifUnchanged = {}
  for (const field of editFields) {
    if (!(field in edit.fields) || latest[field] === edit.fields[field]) continue
    fields[field] = edit.fields[field]
    ifUnchanged[field] = edit.before[field]
  }
  return { fields, ifUnchanged }
}

async function sync() {
  if (busy) return
  setBusy(true)
  const skipped = new Set()
  try {
    let snapshot = await request('/api/workspace')
    online = true
    // Compare each queued field on the server before applying it. An unrelated
    // desktop edit does not interfere with the user's queued fields.
    for (const edit of state.pending.slice()) {
      const lead = snapshot.leads.find(lead => lead.id === edit.id)
      if (!lead) {
        skipped.add(edit.id)
        continue
      }
      const { fields, ifUnchanged } = fieldChanges(edit, lead)
      try {
        const updated = Object.keys(fields).length
          ? await request('/api/leads/' + edit.id, 'PATCH', { ...fields, ifUnchanged })
          : lead
        snapshot.leads = snapshot.leads.map(item => item.id === updated.id ? updated : item)
        saveCache({ leads: snapshot.leads, pending: state.pending.filter(item => item.id !== edit.id) })
      } catch (error) {
        if (!(error instanceof ResponseError) || ![404, 409].includes(error.status)) throw error
        skipped.add(edit.id)
      }
    }
    updateContacts(snapshot.leads)
    status(skipped.size ? 'Connected · review queued edits that conflict' : 'Connected to Lead CRM')
    if (dialog.open && skipped.has(selected)) detail('The desktop changed one of these fields. Discard the queued edit, then review the current contact.')
  } catch (error) {
    online = false
    status(error instanceof ResponseError ? 'CRM connection unavailable' : 'Offline · showing saved contacts')
  } finally {
    setBusy(false)
    render()
    if (dialog.open) {
      const pending = pendingFor(selected)
      byId('discard').hidden = !pending
      if (pending && !state.leads.some(lead => lead.id === selected)) {
        detail('This contact no longer exists on the CRM. You can discard its queued edit.')
      }
    }
  }
}

function phoneActions(phone) {
  const area = byId('actions')
  area.replaceChildren()
  if (typeof phone !== 'string' || !/^\+?[0-9() .-]+$/.test(phone.trim())) return
  const digits = phone.replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15) return
  const international = phone.trim().startsWith('+')
  const call = node('a', 'Call ' + phone)
  call.href = 'tel:' + (international ? '+' : '') + digits
  area.append(call)
  if (international) {
    const wa = node('a', 'Open WhatsApp')
    wa.href = 'https://wa.me/' + digits
    wa.target = '_blank'
    wa.rel = 'noopener noreferrer'
    area.append(wa)
  }
}

function loadForm(lead) {
  byId('lead-title').textContent = lead.name
  byId('lead-location').textContent = [lead.category, lead.area].filter(Boolean).join(' · ')
  for (const field of editFields) form.elements[field].value = lead[field] || ''
  byId('discard').hidden = !pendingFor(lead.id)
  phoneActions(lead.phone)
}

function renderActivities(rows) {
  const list = rows.map(item => {
    const row = node('li')
    row.append(node('strong', item.type + ' · '), document.createTextNode(item.note))
    if (item.createdAt) row.append(node('small', new Date(item.createdAt).toLocaleString()))
    return row
  })
  byId('activities').replaceChildren(...(list.length ? list : [node('li', 'No activities logged.')]))
}

async function openLead(id) {
  const lead = currentLead(id)
  if (!lead) return
  selected = id
  detail(pendingFor(id) ? 'This contact has an edit queued on this device.' : '')
  loadForm(lead)
  activityForm.reset()
  byId('activities').replaceChildren(node('li', online ? 'Loading activity…' : 'Connect to Lead CRM to see activity.'))
  if (!dialog.open) dialog.showModal()
  if (!online) return
  try {
    const record = await request('/api/leads/' + id)
    if (dialog.open && selected === id) renderActivities(record.activities || [])
  } catch {
    if (dialog.open && selected === id) byId('activities').replaceChildren(node('li', 'Could not load activity.'))
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault()
  if (busy) return
  const id = selected
  const lead = state.leads.find(contact => contact.id === id)
  if (!lead) {
    detail('Refresh before changing this contact.')
    return
  }
  const previous = pendingFor(id)
  const fields = {}
  const before = {}
  for (const field of editFields) {
    const baseline = previous && field in previous.before ? previous.before[field] : lead[field]
    const value = form.elements[field].value.trim()
    if (value !== baseline) {
      fields[field] = value
      before[field] = baseline
    }
  }
  const pending = state.pending.filter(edit => edit.id !== id)
  if (Object.keys(fields).length) pending.push({ id, name: lead.name, fields, before })
  if (pending.length > 100) {
    detail('There are 100 edits queued. Sync before adding another.')
    return
  }
  try {
    saveCache({ leads: state.leads, pending })
  } catch {
    detail('This browser could not store the edit. Free some space and try again.')
    return
  }
  byId('discard').hidden = !pendingFor(id)
  if (!pendingFor(id)) {
    detail('No changes to sync.')
    render()
    return
  }
  detail('Edit saved on this device. Checking the local server…')
  await sync()
  if (dialog.open && selected === id && !pendingFor(id)) detail('Saved to Lead CRM.')
  else if (dialog.open && selected === id && !online) detail('Saved on this device. Refresh when the CRM is available.')
})

activityForm.addEventListener('submit', async event => {
  event.preventDefault()
  if (busy) return
  if (!online) {
    detail('Connect to Lead CRM before logging an activity.')
    return
  }
  const id = selected
  const data = Object.fromEntries(new FormData(activityForm))
  setBusy(true)
  try {
    const record = await request('/api/leads/' + id + '/activities', 'POST', data)
    if (dialog.open && selected === id) {
      renderActivities(record.activities || [])
      activityForm.reset()
      detail('Activity recorded.')
    }
  } catch (error) {
    if (dialog.open && selected === id) {
      detail(error instanceof ResponseError ? error.message : 'Could not confirm the activity. Refresh and check before trying again.')
    }
  } finally {
    setBusy(false)
  }
})

function discardEdit(id) {
  try {
    saveCache({ leads: state.leads, pending: state.pending.filter(edit => edit.id !== id) })
  } catch {
    if (dialog.open) detail('The queued edit could not be cleared. Try again.')
    else status('The queued edit could not be cleared. Try again.')
    return
  }
  if (dialog.open && selected === id) {
    detail('Queued edit discarded.')
    const current = currentLead(id)
    if (current) loadForm(current)
    else dialog.close()
  }
  render()
  status(online ? 'Connected to Lead CRM' : 'Offline · showing saved contacts')
}
byId('discard').addEventListener('click', () => discardEdit(selected))

byId('sync').addEventListener('click', () => { void sync() })
byId('sync-contact').addEventListener('click', () => { void sync() })
byId('close').addEventListener('click', () => dialog.close())
byId('search').addEventListener('input', render)
document.querySelectorAll('[data-filter]').forEach(button => {
  button.addEventListener('click', () => {
    filter = button.dataset.filter
    document.querySelectorAll('[data-filter]').forEach(item => item.setAttribute('aria-pressed', String(item === button)))
    render()
  })
})
byId('forget').addEventListener('click', () => {
  if (!window.confirm('Remove this device’s saved contacts and any queued edits? The desktop database stays as it is.')) return
  try {
    localStorage.removeItem(cacheKey)
    state = { leads: [], pending: [] }
    online = false
    fetched = false
    render()
    status('Saved phone data cleared · refresh to reconnect')
  } catch {
    status('Could not clear saved phone data')
  }
})

window.addEventListener('online', () => { void sync() })
render()
void sync()
if (window.isSecureContext && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {})
}
