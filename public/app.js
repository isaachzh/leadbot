const byId = id => document.getElementById(id)
const editor = byId('editor')
const leadForm = byId('lead-form')
const activityForm = byId('activity-form')
const search = byId('search')
const statusFilter = byId('status-filter')
let workspace = { leads: [], followUps: [], bands: [], duplicates: [] }
let currentLead = null

function element(tag, text, className) {
  const item = document.createElement(tag)
  if (text !== undefined) item.textContent = text
  if (className) item.className = className
  return item
}

function button(text, action, className) {
  const item = element('button', text, className)
  item.type = 'button'
  item.addEventListener('click', action)
  return item
}

async function api(path, method = 'GET', body) {
  const options = { method }
  if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' }
    options.body = JSON.stringify(body)
  }
  const response = await fetch(path, options)
  const data = await response.json()
  if (!response.ok) throw new Error(data.error ?? 'Request failed.')
  return data
}

function notice(message = '', isError = false) {
  const region = byId(editor.open ? 'editor-notice' : 'notice')
  region.classList.toggle('error', isError)
  region.textContent = message
}

async function handle(action) {
  try {
    notice()
    await action()
  } catch (error) {
    notice(error.message, true)
  }
}

function markBusy(form, busy) {
  for (const control of form.querySelectorAll('button')) control.disabled = busy
}

function renderContacts() {
  const query = search.value.trim().toLowerCase()
  const filtered = workspace.leads.filter(lead => {
    const matches = [lead.name, lead.category, lead.area, lead.phone, lead.email, lead.address].some(value => value.toLowerCase().includes(query))
    return matches && (!statusFilter.value || lead.status === statusFilter.value)
  })
  byId('empty').hidden = workspace.leads.length > 0
  byId('contact-table').hidden = !filtered.length
  byId('no-matches').hidden = Boolean(filtered.length) || !workspace.leads.length
  const rows = filtered.map(lead => {
    const row = element('tr')
    const business = element('td')
    business.append(button(lead.name, () => handle(() => editLead(lead.id)), 'text-button'))
    if (lead.category || lead.area) business.append(element('small', [lead.category, lead.area].filter(Boolean).join(' · ')))
    const badge = element('td')
    badge.append(element('span', lead.status, lead.status === 'Won' ? 'badge won' : 'badge'))
    row.append(business, badge, element('td', lead.score), element('td', lead.followUp || '—'))
    return row
  })
  byId('contacts').replaceChildren(...rows)
}

function renderOverview() {
  byId('count').textContent = workspace.leads.length
  byId('due-count').textContent = workspace.followUps.length
  byId('won-count').textContent = workspace.leads.filter(lead => lead.status === 'Won').length
  const leadsById = new Map(workspace.leads.map(lead => [lead.id, lead]))
  const due = workspace.followUps.map(id => {
    const lead = leadsById.get(id)
    const item = element('li')
    item.append(button(lead.name, () => handle(() => editLead(lead.id)), 'text-button'), element('small', lead.followUp))
    return item
  })
  byId('due').replaceChildren(...(due.length ? due : [element('li', 'Nothing due today.', 'muted')]))

  const bandRows = workspace.bands.map(band => {
    const line = element('div', undefined, 'band')
    const rate = band.leads ? Math.round(band.won / band.leads * 100) + '%' : '—'
    line.append(element('span', `${band.label} · ${band.won}/${band.leads} won`), element('strong', rate))
    return line
  })
  byId('bands').replaceChildren(...bandRows)
  byId('duplicate-panel').hidden = !workspace.duplicates.length
  const pairs = workspace.duplicates.map(({ left, right, reasons }) => {
    const first = leadsById.get(left)
    const second = leadsById.get(right)
    const block = element('div', undefined, 'duplicate')
    block.append(element('p', `${first.name} #${left} / ${second.name} #${right}`))
    block.append(element('small', `Matching ${reasons.join(' and ')}`))
    const controls = element('div', undefined, 'duplicate-actions')
    controls.append(
      button(`Keep #${left}`, () => handle(() => merge(controls, first, second))),
      button(`Keep #${right}`, () => handle(() => merge(controls, second, first)))
    )
    block.append(controls)
    return block
  })
  byId('duplicates').replaceChildren(...pairs)
}

async function refresh() {
  workspace = await api('/api/workspace')
  renderContacts()
  renderOverview()
}

function populateEditor(lead) {
  currentLead = lead?.id ?? null
  leadForm.reset()
  activityForm.reset()
  if (lead) {
    for (const field of leadForm.elements) {
      if (field.name && field.name in lead) field.value = lead[field.name]
    }
  }
  byId('delete').hidden = currentLead == null
  byId('activity-panel').hidden = currentLead == null
  byId('editor-title').textContent = currentLead == null ? 'Add contact' : lead.name
  byId('editor-notice').textContent = ''
  const activities = (lead?.activities ?? []).map(activity => {
    const line = element('li')
    line.append(element('strong', activity.type), element('small', new Date(activity.createdAt).toLocaleString()), element('p', activity.note))
    return line
  })
  byId('activities').replaceChildren(...(activities.length ? activities : [element('li', 'No interactions recorded yet.', 'muted')]))
  if (!editor.open) editor.showModal()
}

async function editLead(id) {
  populateEditor(await api(`/api/leads/${id}`))
}

async function merge(controls, keep, remove) {
  if (!confirm(`Keep ${keep.name} #${keep.id} and move the activity history from #${remove.id}? The latter contact profile will be deleted.`)) return
  markBusy(controls, true)
  try {
    await api('/api/merge', 'POST', { keep: keep.id, remove: remove.id })
    await refresh()
    notice('Records merged. Both activity histories are in the retained contact.')
  } finally {
    markBusy(controls, false)
  }
}

search.addEventListener('input', renderContacts)
statusFilter.addEventListener('change', renderContacts)
byId('new-lead').addEventListener('click', () => populateEditor())
byId('close-dialog').addEventListener('click', () => editor.close())
byId('seed').addEventListener('click', () => handle(async () => {
  const trigger = byId('seed')
  trigger.disabled = true
  try {
    await api('/api/demo', 'POST', {})
    await refresh()
    notice('Three fictional contacts added.')
  } finally {
    trigger.disabled = false
  }
}))
leadForm.addEventListener('submit', event => {
  event.preventDefault()
  handle(async () => {
    markBusy(leadForm, true)
    try {
      const body = Object.fromEntries(new FormData(leadForm))
      await api(currentLead ? `/api/leads/${currentLead}` : '/api/leads', currentLead ? 'PATCH' : 'POST', body)
      editor.close()
      await refresh()
      notice('Contact saved.')
    } finally {
      markBusy(leadForm, false)
    }
  })
})
byId('delete').addEventListener('click', () => handle(async () => {
  if (!currentLead || !confirm('Delete this contact and its activity history?')) return
  markBusy(leadForm, true)
  try {
    await api(`/api/leads/${currentLead}`, 'DELETE', {})
    editor.close()
    await refresh()
    notice('Contact deleted.')
  } finally {
    markBusy(leadForm, false)
  }
}))
activityForm.addEventListener('submit', event => {
  event.preventDefault()
  handle(async () => {
    const body = Object.fromEntries(new FormData(activityForm))
    markBusy(activityForm, true)
    try {
      populateEditor(await api(`/api/leads/${currentLead}/activities`, 'POST', body))
      notice('Activity logged.')
    } finally {
      markBusy(activityForm, false)
    }
  })
})
const discoveryForm = byId('discovery-form')
const discoveryNotice = byId('discovery-notice')
const discoveryResults = byId('discovery-results')

async function loadDiscoveryOptions() {
  const { categories, live } = await api('/api/discovery/options')
  const category = discoveryForm.elements.category
  category.replaceChildren(...categories.map(value => {
    const option = element('option', value[0].toUpperCase() + value.slice(1))
    option.value = value
    return option
  }))
  if (live) {
    const option = element('option', 'OpenStreetMap')
    option.value = 'osm'
    discoveryForm.elements.source.append(option)
  }
  discoveryForm.querySelector('button').disabled = false
}

function discoveryCard(result) {
  const card = element('li', undefined, 'discovery-card')
  const details = [
    result.address || result.area,
    result.phone,
    result.email,
    result.website,
    result.workingHours,
    result.rating == null ? 'Rating unavailable' : result.rating + ' / 5',
    result.reviews == null ? 'Review count unavailable' : result.reviews + ' reviews'
  ].filter(Boolean)
  card.append(element('h3', result.name), element('p', details.join(' · '), 'muted'))
  card.append(button('Review contact', () => populateEditor(result)))
  return card
}

discoveryForm.addEventListener('submit', async event => {
  event.preventDefault()
  markBusy(discoveryForm, true)
  discoveryResults.replaceChildren()
  discoveryNotice.textContent = 'Searching…'
  discoveryNotice.classList.remove('error')
  try {
    const body = Object.fromEntries(new FormData(discoveryForm))
    const { results, attribution, attributionUrl } = await api('/api/discovery/search', 'POST', body)
    discoveryResults.replaceChildren(...results.map(discoveryCard))
    discoveryNotice.textContent = (results.length ? results.length + ' results. ' : 'No results for this category and area. ') + attribution
    if (attributionUrl === 'https://www.openstreetmap.org/copyright') {
      const link = element('a', 'Map data licence')
      link.href = attributionUrl
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      discoveryNotice.append(' ', link)
    }
  } catch (error) {
    discoveryNotice.classList.add('error')
    discoveryNotice.textContent = error.message
  } finally {
    markBusy(discoveryForm, false)
  }
})

handle(refresh)
loadDiscoveryOptions().catch(error => {
  discoveryNotice.classList.add('error')
  discoveryNotice.textContent = error.message
})
