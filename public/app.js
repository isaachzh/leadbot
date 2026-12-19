// Desktop view of the original local Lead CRM workflow.
// API responses are always rendered as text or escaped before entering markup.
'use strict'

const $ = id => document.getElementById(id)
const statuses = ['New', 'Contacted', 'Replied', 'Won', 'Closed']
const statusStyles = { New: 'new', Contacted: 'messaged', Replied: 'replied', Won: 'closed', Closed: 'not_interested' }
const statusColors = ['var(--a)', 'var(--blue)', 'var(--purple)', 'var(--green)', 'var(--t3)']
const fields = ['name', 'category', 'area', 'phone', 'email', 'website', 'address', 'workingHours', 'sourceUrl', 'rating', 'reviews', 'status', 'followUp', 'notes', 'dealUpfront', 'dealMonthly', 'closedDate']
const S = { page: 'dashboard', view: 'grid', limit: 30, filters: { status: 'all', category: 'all', search: '', hours: 'all', website: 'all' } }
let workspace = { leads: [], bands: [], followUps: [], duplicates: [], activity: { today: 0, week: 0 } }
let current = null
let discovery = []
let searching = false

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}
function node(tag, value, className = '') {
  const el = document.createElement(tag)
  if (value !== undefined) el.textContent = value
  if (className) el.className = className
  return el
}
function btn(text, fn, cls = 'btn-sec') {
  const el = node('button', text, cls)
  el.type = 'button'
  el.addEventListener('click', fn)
  return el
}
function text(id, value) { if ($(id)) $(id).textContent = String(value) }
function html(id, value) { if ($(id)) $(id).innerHTML = value }
function empty(label) { return '<div class="empty"><div class="empty-txt">' + esc(label) + '</div></div>' }
function safeGet(key, fallback = '') { try { return localStorage.getItem('lead-local-' + key) ?? fallback } catch { return fallback } }
function safeSet(key, value) { try { localStorage.setItem('lead-local-' + key, value) } catch { toast('Browser storage is unavailable.', 'error') } }
function today() { const d = new Date(); return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-') }
function localDay(iso) { if (!iso) return ''; const d = new Date(iso); return Number.isFinite(d.valueOf()) ? [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-') : '' }
function dateLabel(iso) { if (!iso) return ''; const d = new Date(iso); return Number.isFinite(d.valueOf()) ? d.toLocaleString() : iso }
function money(value) { return Number(value || 0).toLocaleString('en-MY', { maximumFractionDigits: 2 }) }
function ratio(n, d) { return d ? Math.round(n / d * 100) : 0 }
function active(lead) { return !['Won', 'Closed'].includes(lead.status) }
function reached(lead) { return ['Contacted', 'Replied', 'Won'].includes(lead.status) }
function replied(lead) { return ['Replied', 'Won'].includes(lead.status) }
function scoreClass(score) { return score >= 70 ? 's-hot' : score >= 45 ? 's-warm' : 's-cold' }
function badge(lead) { return '<span class="bdg b-' + (statusStyles[lead.status] || 'new') + '">' + esc(lead.status) + '</span>' }
function hoursState(lead) { return ['open','closing_soon','closed'].includes(lead.hoursStatus) ? lead.hoursStatus : 'unknown' }
function hoursBadge(lead) {
  const state = hoursState(lead)
  const labels = { open: 'Open', closing_soon: 'Closing', closed: 'Closed' }
  return labels[state] ? '<span class="hrs-' + (state === 'closing_soon' ? 'closing' : state) + '">' + (state === 'closed' ? '● ' : '<span class="pulse-dot"></span>') + labels[state] + '</span>' : ''
}
function toast(message, type = 'info') {
  const wrap = $('toastWrap')
  if (!wrap) return
  const item = node('div', message, 'toast t-' + type)
  wrap.append(item)
  setTimeout(() => item.remove(), 4600)
}
async function api(path, method = 'GET', body) {
  const options = { method }
  if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' }
    options.body = JSON.stringify(body)
  }
  const response = await fetch(path, options)
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Request failed.')
  return result
}
async function handle(action) {
  try { await action() } catch (error) { toast(error.message, 'error') }
}
async function refresh() {
  workspace = await api('/api/workspace')
  renderDashboard()
  renderStats()
  renderCategories()
  renderLeads()
}

function feed(lead, sub, suffix = '') {
  return '<div class="feed-item" tabindex="0" role="button" onclick="openLead(' + lead.id + ')" onkeydown="if(event.key===\'Enter\')openLead(' + lead.id + ')"><div class="feed-dot"></div><div class="feed-body"><div class="feed-name">' + esc(lead.name) + '</div><div class="feed-meta">' + sub + '</div></div>' + suffix + '</div>'
}
function groupRows(leads) {
  const groups = new Map()
  for (const lead of leads) {
    const label = lead.category || 'Unknown'
    const rows = groups.get(label) || []
    rows.push(lead)
    groups.set(label, rows)
  }
  return [...groups].sort((a, b) => b[1].length - a[1].length)
}
function renderFunnel(id) {
  html(id, statuses.map((status, index) => {
    const n = workspace.leads.filter(lead => lead.status === status).length
    const pct = Math.max(ratio(n, workspace.leads.length), n ? 6 : 0)
    return '<div class="fn-row"><span class="fn-lbl">' + status + '</span><div class="fn-bg"><div class="fn-bar" style="width:' + pct + '%;background:' + statusColors[index] + '">' + (n || '') + '</div></div><span class="fn-n" style="color:' + statusColors[index] + '">' + n + '</span></div>'
  }).join(''))
}

function recalcPipeline() {
  const count = workspace.leads.filter(lead => active(lead) && reached(lead)).length
  const raw = Number($('pipeRate')?.value || 0)
  const rate = Number.isFinite(raw) && raw >= 0 ? raw : 0
  text('pipeValue', 'RM ' + money(rate * count))
  text('pipeCount', count + ' active leads')
  safeSet('pipe-rate', rate)
}
function renderDashboard() {
  const leads = workspace.leads
  const day = today()
  const wins = leads.filter(l => l.status === 'Won')
  text('hdrCount', leads.length + ' leads')
  text('st-total', leads.length)
  text('st-today', leads.filter(l => localDay(l.createdAt) === day).length)
  text('st-contacted', leads.filter(reached).length)
  text('st-closed', wins.length)
  recalcPipeline()
  const priority = lead => Number(lead.score || 0) + (['open','closing_soon'].includes(hoursState(lead)) ? 20 : 0) + (lead.followUp && lead.followUp <= day ? 30 : 0) + (lead.status === 'New' ? 10 : 0)
  const ranked = leads.filter(active).sort((a, b) => priority(b) - priority(a)).slice(0,5)
  html('dash-hitlist', ranked.map(l => feed(l, hoursBadge(l) + (l.followUp && l.followUp <= day ? '<span class="overdue-badge">Due</span> ' : '') + esc(l.area), '<span class="lc-score ' + scoreClass(l.score) + '">' + Number(l.score || 0) + '</span>')).join('') || empty('No leads to action'))
  const lookup = new Map(leads.map(l => [l.id, l]))
  html('dash-followups', workspace.followUps.map(id => lookup.get(id)).filter(Boolean).slice(0,5).map(l => feed(l, esc([l.category, 'Follow-up: ' + l.followUp].filter(Boolean).join(' · ')), '<span class="overdue-badge">' + (l.followUp < day ? 'Overdue' : 'Today') + '</span>')).join('') || empty('No follow-ups due'))
  html('dash-recent', leads.slice().sort((a,b) => b.id-a.id).slice(0,5).map(l => feed(l, esc([l.category,l.area,localDay(l.createdAt)].filter(Boolean).join(' · ')), badge(l))).join('') || empty('No leads yet'))
  const categories = groupRows(leads)
  const max = Math.max(1, ...categories.map(([,rows]) => rows.length))
  html('dash-cats', categories.slice(0,8).map(([category, rows]) => '<div class="cat-row"><div class="cat-top"><span class="cat-name">' + esc(category) + '</span><span class="cat-n">' + rows.length + '</span></div><div class="bar-bg"><div class="bar" style="width:' + ratio(rows.length,max) + '%"></div></div></div>').join('') || empty('No data'))
  renderFunnel('dash-funnel')
  const nReach = leads.filter(reached).length
  const nReply = leads.filter(replied).length
  text('wa-today', workspace.activity?.today ?? 0)
  text('wa-week', workspace.activity?.week ?? 0)
  text('conv-reply', ratio(nReply, nReach))
  text('conv-close', ratio(wins.length, nReply))
  if ($('conv-bar')) $('conv-bar').style.width = ratio(nReply,nReach) + '%'
  const sum = (rows, field) => rows.reduce((n,l) => n + Number(l[field] || 0), 0)
  const thisMonth = wins.filter(l => l.closedDate?.slice(0,7) === day.slice(0,7))
  text('cash-upfront', money(sum(wins,'dealUpfront')))
  text('cash-mrr', money(sum(wins,'dealMonthly')))
  text('cash-arr', money(sum(wins,'dealMonthly') * 12))
  text('cash-month', money(sum(thisMonth,'dealUpfront')))
  text('cash-month-deals', thisMonth.length)
  text('cash-active', wins.length)
  text('cash-total-deals', wins.length)
}
function renderStats() {
  const leads = workspace.leads
  const nReach = leads.filter(reached).length, nReply = leads.filter(replied).length, nWon = leads.filter(l => l.status === 'Won').length
  const kpis = [['reach',nReach,leads.length], ['reply',nReply,nReach], ['close',nWon,nReply], ['overall',nWon,leads.length]]
  for (const [key,n,d] of kpis) { text('kpi-' + key, ratio(n,d) + '%'); if (key !== 'overall') text('kpi-' + key + '-sub', n + ' / ' + d) }
  html('score-chart', workspace.bands.map((b,i) => '<div class="score-cell tier-' + ['hot','warm','cold'][i] + '"><div class="score-tier">' + esc(b.label) + '</div><div class="score-rate">' + ratio(b.won,b.leads) + '%</div><div class="score-meta">' + b.won + ' / ' + b.leads + ' won</div></div>').join(''))
  html('cat-rate-chart', groupRows(leads).map(([category,rows]) => '<div class="cat-row"><div class="cat-top"><span class="cat-name">' + esc(category) + '</span><span class="cat-n">' + ratio(rows.filter(replied).length,rows.filter(reached).length) + '%</span></div><div class="bar-bg"><div class="bar" style="width:' + ratio(rows.filter(replied).length,rows.filter(reached).length) + '%"></div></div></div>').join('') || empty('No data'))
  renderFunnel('stats-funnel')
  html('stats-status', statuses.map((status,index) => '<div class="stat-row"><span>' + status + '</span><span class="bdg b-' + statusStyles[status] + '">' + leads.filter(l => l.status === status).length + '</span></div>').join(''))
}

function showPg(name, button) {
  if (!$('pg-' + name)) return
  S.page = name
  for (const page of document.querySelectorAll('.pg')) page.classList.toggle('on', page.id === 'pg-' + name)
  for (const candidate of document.querySelectorAll('.nav .nb')) candidate.classList.toggle('on', candidate === button || (!button && candidate.getAttribute('onclick')?.includes("'" + name + "'")))
  window.scrollTo(0, 0)
  if (name !== 'scraper') handle(refresh)
}
function renderCategories() {
  const target = $('catFilters')
  if (!target) return
  target.replaceChildren()
  for (const [name] of [['all'], ...groupRows(workspace.leads)]) {
    const chip = node('button', name === 'all' ? 'All Types' : name, 'chip' + (S.filters.category === name ? ' on' : '')); chip.type = 'button'
    chip.dataset.cat = name
    chip.onclick = () => setCat(name, chip)
    target.append(chip)
  }
}
function synchronizeFilters() {
  for (const [id, key, attr] of [['statusFilters','status','st'],['catFilters','category','cat'],['hoursFilters','hours','hf'],['websiteFilters','website','wf']]) {
    for (const chip of document.querySelectorAll('#' + id + ' .chip')) chip.classList.toggle('on',chip.dataset[attr] === S.filters[key])
  }
  $('qfOpenChip')?.classList.toggle('on', S.filters.hours === 'open')
  $('qfClosingChip')?.classList.toggle('on', S.filters.hours === 'closing_soon')
  if ($('searchIn')) $('searchIn').value = S.filters.search
  updateAdvCount()
}
function resetAndLoad() { S.limit = 30; synchronizeFilters(); renderLeads() }
function setSt(value) { S.filters.status = value; resetAndLoad() }
function setCat(value) { S.filters.category = value; resetAndLoad() }
function setHF(value) { S.filters.hours = value; resetAndLoad() }
function setWF(value) { S.filters.website = value; resetAndLoad() }
function debSearch() { S.filters.search = $('searchIn').value; S.limit=30; renderLeads() }
function toggleOpenNowFilter() { setHF(S.filters.hours === 'open' ? 'all' : 'open') }
function toggleClosingFilter() { setHF(S.filters.hours === 'closing_soon' ? 'all' : 'closing_soon') }
function toggleAdvFilters() { $('advFilters')?.classList.toggle('open'); if ($('advFilterCaret')) $('advFilterCaret').style.transform=$('advFilters')?.classList.contains('open')?'rotate(180deg)':'' }
function updateAdvCount() { const count = Number(S.filters.hours !== 'all') + Number(S.filters.website !== 'all'); if ($('advFilterCount')) { text('advFilterCount',count); $('advFilterCount').style.display=count?'inline-flex':'none' } }
function setView(view) {
  S.view = view === 'list' ? 'list' : 'grid'
  for (const name of ['list','grid']) $('vb-' + name)?.classList.toggle('on', S.view === name)
  $('leadsList')?.classList.toggle('grid-view',S.view === 'grid')
  renderLeads()
}
function loadMoreLeads() { S.limit += 30; renderLeads() }
function renderLeads() {
  const target = $('leadsList')
  if (!target) return
  const f = S.filters, query=f.search.trim().toLowerCase()
  const rows = workspace.leads.filter(l => [l.name,l.phone,l.address,l.area,l.category,l.email].join(' ').toLowerCase().includes(query)
    && (f.status==='all'||l.status===f.status)
    && (f.category==='all'||(l.category||'Unknown')===f.category)
    && (f.hours==='all'||hoursState(l)===f.hours)
    && (f.website==='all'||Boolean(l.website)===(f.website==='1')))
  text('leadsCount', rows.length + ' total')
  if ($('loadMore')) $('loadMore').style.display=rows.length>S.limit?'block':'none'
  html('leadsList', rows.slice(0,S.limit).map(l => '<div class="lc" data-hrs="' + hoursState(l) + '" data-status="' + statusStyles[l.status] + '" id="lc-' + l.id + '" tabindex="0" role="button" onclick="openLead(' + l.id + ')" onkeydown="if(event.key===\'Enter\')openLead(' + l.id + ')"><div class="lc-top"><div class="lc-name">' + esc(l.name) + '</div><span class="lc-score ' + scoreClass(l.score) + '">' + Number(l.score||0) + '</span></div><div class="lc-meta">' + badge(l) + (l.rating ? '<span class="rpill">★ ' + Number(l.rating) + '</span>':'') + (l.reviews ? '<span class="rev-pill">' + Number(l.reviews) + '</span>':'') + hoursBadge(l) + '</div><div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:6px">' + (l.website?'<span class="web-yes">Website</span>':'<span class="web-no">No site</span>') + '<span style="font-size:11px;color:var(--t2)">' + esc([l.area,l.category].filter(Boolean).join(' · ')) + '</span></div>' + (l.phone?'<div class="lc-phone">' + esc(l.phone) + '</div>':'') + (l.activityCount?'<div class="act-badge">' + Number(l.activityCount) + ' activities</div>':'') + '</div>').join('') || empty(workspace.leads.length ? 'No leads found for these filters' : 'No leads yet · add a contact or use Scraper'))
}
function savedViews() { try { const parsed=JSON.parse(safeGet('saved-views','[]')); return Array.isArray(parsed)?parsed:[] } catch { return [] } }
function renderSavedViews() {
  const container=$('savedViews')
  if (!container) return
  container.replaceChildren()
  for (const [i,view] of savedViews().entries()) {
    container.append(btn(String(view.name).slice(0,40),()=>{ S.filters={...S.filters,...view.filters}; resetAndLoad() },'chip'))
    container.append(btn('×',()=>{ safeSet('saved-views',JSON.stringify(savedViews().filter((_,idx)=>idx!==i))); renderSavedViews() }, 'chip'))
  }
  container.append(btn('+ Save view',()=>{ const name=prompt('Name this saved view'); if (!name?.trim()) return; safeSet('saved-views',JSON.stringify([...savedViews(),{name:name.trim().slice(0,40),filters:{...S.filters}}])); renderSavedViews() },'chip'))
  container.append(btn('Reset',()=>{ S.filters={status:'all',category:'all',search:'',hours:'all',website:'all'}; resetAndLoad() },'chip'))
}

function closeDetail() { current = null; $('detail')?.classList.remove('on') }
function showDetail(title) { text('dTitle',title); $('detail').classList.add('on'); $('detail').scrollTop=0; $('detail').focus?.() }
function openLead(id) { return handle(async()=>{ current=await api('/api/leads/' + id); renderDetail(current); showDetail(current.name) }) }
function newLead(draft = {}) { current = {...draft,id:null,status:'New'}; renderDetail(current); showDetail('Add Lead') }
function infoRow(label, value) { return '<div class="info-row"><span class="info-lbl">' + esc(label) + '</span><span class="info-val">' + esc(value || '—') + '</span></div>' }
function input(label,key,value,type='text',attrs='') { return '<label class="ef-row"><span class="ef-label">' + esc(label) + '</span><input class="ef-input" name="' + key + '" type="' + type + '" value="' + esc(value ?? '') + '" ' + attrs + '></label>' }
function safeLink(value) {
  if (!value) return ''
  try { const url = new URL(value.includes('://')?value:'https://'+value); return ['http:','https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '' } catch { return '' }
}
function renderDetail(lead) {
  const existing=Boolean(lead.id)
  const amountFields=input('Upfront (RM)','dealUpfront',lead.dealUpfront,'number','min="0" step="0.01"') + input('Monthly (RM)','dealMonthly',lead.dealMonthly,'number','min="0" step="0.01"') + input('Closed date','closedDate',lead.closedDate,'date')
  const fieldsHtml=[
    input('Business name','name',lead.name,'text','required maxlength="200"'),
    input('Category','category',lead.category),input('Area','area',lead.area),
    input('Phone','phone',lead.phone,'tel'),input('Email','email',lead.email),
    input('Address','address',lead.address),input('Website','website',lead.website),
    input('Opening hours','workingHours',lead.workingHours),input('Source URL','sourceUrl',lead.sourceUrl),
    input('Rating (0–5)','rating',lead.rating,'number','min="0" max="5" step="0.1"'),
    input('Review count','reviews',lead.reviews,'number','min="0" step="1"'),
  ].join('')
  const statusField='<label class="ef-row"><span class="ef-label">Status</span><select class="ef-input" name="status">' + statuses.map(s=>'<option' + (s===lead.status?' selected':'') + '>' + s + '</option>').join('') + '</select></label>'
  const followup=input('Follow-up date','followUp',lead.followUp,'date')
  const noteField='<label><span class="form-lbl">Notes</span><textarea class="tx" name="notes" rows="3" maxlength="4000">' + esc(lead.notes) + '</textarea></label>'
  const title='<div class="sec-label" style="margin:0">Business Info</div>'
  const pipeline=existing?'<div class="pipeline">' + statuses.map(s=>'<div class="ps ps-' + statusStyles[s] + (lead.status===s?' on':'') + '" role="button" tabindex="0" onclick="setSt2(' + lead.id + ',\'' + s + '\')" onkeydown="if(event.key===\'Enter\')setSt2(' + lead.id + ',\'' + s + '\')">' + s + '</div>').join('') + '</div>':''
  const info=existing?'<div class="info-block">'+ infoRow('Phone',lead.phone)+infoRow('Email',lead.email)+infoRow('Address',lead.address)+infoRow('Rating',lead.rating)+infoRow('Reviews',lead.reviews)+infoRow('Website',lead.website)+infoRow('Hours',lead.workingHours)+infoRow('Source',lead.sourceUrl)+infoRow('Added',localDay(lead.createdAt))+'</div>':''
  const controls=existing?'<div class="card"><div class="sec-label">Activity Log</div><form id="activityForm" style="display:grid;gap:8px;margin-bottom:12px"><select class="in" name="type"><option>Note</option><option>Call</option><option>Email</option><option>Meeting</option></select><input class="in" name="note" placeholder="Record an interaction" maxlength="2000" required><button class="btn-pri" type="submit">Log activity</button></form><div id="actLog">'+ (lead.activities||[]).map(a=>'<div class="act-item"><b>'+esc(a.type)+'</b><div style="white-space:pre-wrap">'+esc(a.note)+'</div><div style="font-size:11px;color:var(--t3)">'+esc(dateLabel(a.createdAt))+'</div></div>').join('') + '</div></div><button class="act-btn btn-sec" style="color:var(--red)" onclick="deleteLead(' + lead.id + ')">Delete This Lead</button>':''
  html('dBody','<div style="font-size:12px;color:var(--t2);margin-bottom:14px">' + esc([lead.category,lead.area].filter(Boolean).join(' · ')) + ' ' + hoursBadge(lead) + '</div>' + pipeline + '<div class="card"><div style="display:flex;align-items:center;margin-bottom:6px">' + title + (existing?'<span class="edit-toggle" onclick="toggleEdit()">Edit</span>':'') + '</div>' + info + '<form id="leadForm" style="display:grid;gap:8px;' + (existing?'display:none':'') + '">' + fieldsHtml + statusField + followup + noteField + '<div class="sec-label">Deal amounts (optional)</div>' + amountFields + '<button class="ef-save" type="submit">Save contact</button></form></div>' + (existing?'<div class="card"><div class="sec-label">Notes</div><div style="white-space:pre-wrap;color:var(--t2);margin-bottom:8px">' + esc(lead.notes || 'No notes yet') + '</div><div class="sec-label">Follow-up Date</div><div style="display:flex;gap:8px;margin-bottom:8px"><input type="date" class="in" id="fuDate" value="' + esc(lead.followUp) + '"><button class="act-btn btn-sec" onclick="saveFollowup(' + lead.id + ')">Set</button></div><div style="font-size:12px;color:var(--t2)">Recorded upfront RM ' + money(lead.dealUpfront) + ' · monthly RM ' + money(lead.dealMonthly) + '</div></div>':'') + controls)
  if (existing) {
    const links=node('div',undefined,'act-grid')
    if (lead.phone) { const digits=lead.phone.replace(/[^0-9+]/g,''); if (/^\+?\d{6,18}$/.test(digits)) { const link=node('a','Call','act-btn btn-call');link.href='tel:'+digits;links.append(link); if (digits.startsWith('+')) {const wa=node('a','Open WhatsApp','act-btn btn-wa');wa.href='https://wa.me/'+digits.slice(1);wa.target='_blank';wa.rel='noopener noreferrer';links.append(wa)} } }
    const site=safeLink(lead.website);if(site){const link=node('a','Website','act-btn btn-sec');link.href=site;link.target='_blank';link.rel='noopener noreferrer';links.append(link)}
    if (links.children.length) $('dBody').insertBefore(links,$('dBody').firstChild.nextSibling)
  }
  $('leadForm').onsubmit=event=>{ event.preventDefault(); saveEdits(lead.id) }
  if ($('activityForm')) $('activityForm').onsubmit=event=>{ event.preventDefault(); handle(async()=>{ await api('/api/leads/'+lead.id+'/activities','POST',Object.fromEntries(new FormData(event.target))); await refresh(); await openLead(lead.id); toast('Activity logged','success') }) }
}
function toggleEdit() { if ($('leadForm')) $('leadForm').style.display=$('leadForm').style.display==='none'?'grid':'none' }
function saveEdits(id) {
  return handle(async()=>{
    const form=$('leadForm'); if (!form?.reportValidity()) return
    const button=form.querySelector('button[type=submit]'); button.disabled=true
    try {
      const data=Object.fromEntries(new FormData(form)), payload={}, ifUnchanged={}
      for (const field of fields) {
        if (!(field in data)) continue
        if (!id || String(current[field] ?? '') !== data[field]) {
          payload[field]=data[field]
          if (id && ['status','followUp','notes'].includes(field)) ifUnchanged[field]=String(current[field] ?? '')
        }
      }
      if (Object.keys(ifUnchanged).length) payload.ifUnchanged=ifUnchanged
      const saved=await api(id?'/api/leads/'+id:'/api/leads',id?'PATCH':'POST',payload)
      await refresh()
      current=saved; renderDetail(saved); showDetail(saved.name); toast('Contact saved','success')
    } finally { if (button.isConnected) button.disabled=false }
  })
}
function setSt2(id,status) { return handle(async()=>{ await api('/api/leads/'+id,'PATCH',{status,ifUnchanged:{status:current.status}}); await refresh(); await openLead(id); toast('Status updated','success') }) }
function saveFollowup(id) { return handle(async()=>{ await api('/api/leads/'+id,'PATCH',{followUp:$('fuDate').value,ifUnchanged:{followUp:current.followUp}});await refresh();await openLead(id);toast('Follow-up saved','success') }) }
function deleteLead(id) { if (!confirm('Delete this contact and its activity history?')) return; return handle(async()=>{await api('/api/leads/'+id,'DELETE',{});closeDetail();await refresh();toast('Contact removed','success')}) }
function openCashList() { closeDetail(); showPg('leads'); S.filters={status:'Won',category:'all',search:'',hours:'all',website:'all'};resetAndLoad() }

function rng(el,id) { text(id,el.value) }
async function loadOptions() {
  const options=await api('/api/discovery/options')
  const select=$('scrCats')
  if(select) {
    select.replaceChildren()
    for(const value of options.categories){ const option=node('option',value[0].toUpperCase()+value.slice(1));option.value=value;select.append(option) }
  }
  const live=$('scrSource')?.querySelector('option[value="osm"]')
  if(live) live.disabled=!options.live
}
function renderDiscovery() {
  const box=$('scrapeResults')
  if(!box)return
  box.replaceChildren()
  if(!discovery.length){box.append(node('div','No matching businesses in this preview.','empty-txt'));return}
  for(const result of discovery){
    const card=node('div',undefined,'lc')
    card.append(node('div',result.name,'lc-name'))
    card.append(node('div',[result.address||result.area,result.phone,result.email,result.website,result.workingHours,result.rating==null?'Rating unavailable':result.rating+' / 5',result.reviews==null?'Review count unavailable':result.reviews+' reviews'].filter(Boolean).join(' · '),'lc-meta'))
    const review=btn('Review contact',()=>newLead(result),'btn-sec')
    card.append(review);box.append(card)
  }
}
function toggleScrape() {
  if(searching)return
  return handle(async()=>{
    const area=$('scrArea').value.trim(), source=$('scrSource').value, category=$('scrCats').value, limit=Number($('maxLeads').value)
    if(!area){toast('Enter a city or town','error');$('scrArea').focus();return}
    searching=true
    const start=$('startBtn');start.disabled=true
    $('progWrap').classList.add('on'); $('progWrap').style.display='block'
    text('progTxt','Searching…');text('progN','');$('progBar').style.width='10%'
    $('scrapeResults').replaceChildren();text('logBox','');text('scrapeAttribution','')
    if($('logBox')) $('logBox').style.display='block'
    try {
      const data=await api('/api/discovery/search','POST',{category,area,source,limit})
      const min=Number($('minRev').value)
      discovery=data.results.filter(r=>(!$('noWebTgl').checked||!r.website)&&(!min||(r.reviews!=null&&r.reviews>=min)))
      renderDiscovery()
      text('progTxt','Search complete');text('progN',discovery.length+' results');$('progBar').style.width='100%'
      $('logBox').style.display='none';$('scrapeAttribution').replaceChildren(node('span',data.attribution+' · Review before saving. '+(source==='osm'?'Ratings and review counts may be unavailable.':'')))
      if(data.attributionUrl==='https://www.openstreetmap.org/copyright'){const link=node('a','Map data licence');link.href=data.attributionUrl;link.target='_blank';link.rel='noopener noreferrer';$('scrapeAttribution').append(' ',link)}
    } catch(error) {
      discovery=[];text('progTxt','Search unavailable');text('progN','');$('progBar').style.width='0%';text('logBox',error.message);throw error
    } finally {searching=false;start.disabled=false}
  })
}
function openSettings() { $('settingsOverlay')?.classList.add('on') }
function closeSettings() { $('settingsOverlay')?.classList.remove('on') }
function applyColor(color) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return
  document.documentElement.style.setProperty('--a',color)
  const rgb=color.slice(1).match(/../g).map(x=>parseInt(x,16)).join(',')
  document.documentElement.style.setProperty('--a-dim','rgba('+rgb+',.14)')
  document.documentElement.style.setProperty('--a-glow','rgba('+rgb+',.28)')
  if($('colorPickInput'))$('colorPickInput').value=color
  if($('colorPickPreview'))$('colorPickPreview').style.background=color
  safeSet('accent',color)
}
function setHrsTint(value) { $('leadsList')?.classList.toggle('hrs-tint',Boolean(value));safeSet('hours-tint',value?'1':'0') }
function loadDemo() { closeSettings(); return handle(async()=>{ await api('/api/demo','POST',{});await refresh();toast('Three fictional contacts added','success') }) }
function openDupes() {
  closeSettings();current=null
  const pairs=workspace.duplicates.map(({left,right,reasons})=>{
    const a=workspace.leads.find(l=>l.id===left), b=workspace.leads.find(l=>l.id===right)
    if(!a||!b)return ''
    return '<div class="card"><div class="sec-label">Possible match · '+esc(reasons.join(' and '))+'</div><p style="margin-bottom:10px">'+esc(a.name)+' #'+a.id+' / '+esc(b.name)+' #'+b.id+'</p><div class="act-grid"><button class="btn-sec" onclick="mergeLeads('+left+','+right+')">Keep #'+left+'</button><button class="btn-sec" onclick="mergeLeads('+right+','+left+')">Keep #'+right+'</button></div></div>'
  }).join('')
  html('dBody', pairs||empty('No possible duplicates'));showDetail('Duplicate Detector')
}
function mergeLeads(keep,remove) { if(!confirm('Retain this contact and move the other contact’s activity history into it?'))return;return handle(async()=>{await api('/api/merge','POST',{keep,remove});await refresh();openDupes();toast('Records merged','success')}) }
function openDataCleaner() { openDupes() }

if($('pipeRate')) $('pipeRate').value=safeGet('pipe-rate','0')
applyColor(safeGet('accent','#c9a96e'))
if($('colorSwatches')) {
  for(const color of ['#c9a96e','#60a5fa','#34d399','#a78bfa','#fbbf24','#f87171']){
    const swatch=btn('',()=>applyColor(color),'color-swatch');swatch.style.background=color;swatch.setAttribute('aria-label','Set accent '+color);$('colorSwatches').append(swatch)
  }
}
if($('hrsTintToggle')) $('hrsTintToggle').checked=safeGet('hours-tint','1')==='1'
setHrsTint(safeGet('hours-tint','1')==='1')
renderSavedViews()
synchronizeFilters()
handle(refresh)
handle(loadOptions)
