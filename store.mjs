import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

export const statuses = ['New', 'Contacted', 'Replied', 'Won', 'Closed']
export const activityTypes = ['Note', 'Call', 'Email', 'Meeting']

export class InputError extends Error {}

const fields = ['name', 'category', 'area', 'phone', 'email', 'website', 'address', 'workingHours', 'sourceUrl', 'rating', 'reviews', 'status', 'followUp', 'notes', 'dealUpfront', 'dealMonthly', 'closedDate']

function localDate() {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(value => String(value).padStart(2, '0')).join('-')
}

function cleanText(value, field, max = 200) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string' || value.length > max) {
    throw new InputError(`${field} must contain at most ${max} characters.`)
  }
  return value.trim()
}

function cleanNumber(value, field, max) {
  if (value === undefined || value === null || value === '') return 0
  if (typeof value !== 'string' && typeof value !== 'number') throw new InputError(`Invalid ${field}.`)
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0 || number > max || (field === 'reviews' && !Number.isInteger(number))) {
    throw new InputError(`Invalid ${field}.`)
  }
  return number
}

function cleanDate(value) {
  const day = cleanText(value, 'Follow-up date', 10)
  if (day) {
    const parsed = new Date(`${day}T00:00:00Z`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== day) {
      throw new InputError('Choose a valid follow-up date.')
    }
  }
  return day
}

// Preserve the original CRM weighting for ratings, logarithmic review volume and missing websites.
export function leadScore(lead) {
  const ratingWeight = (lead.rating / 5) * 60
  const reviewsWeight = Math.min(Math.log10(lead.reviews + 1) / 2.5, 1) * 40
  return Math.min(Math.round((ratingWeight + reviewsWeight) * (lead.website ? 1 : 1.4)), 100)
}

function matchKeys(lead) {
  let digits = lead.phone.replace(/\D/g, '')
  // Malaysian local numbers and their +60 form should match, as in the original CRM.
  if (digits.length >= 8 && digits.startsWith('0') && !digits.startsWith('00')) digits = '60' + digits.slice(1)
  return [lead.name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' '), digits]
}

function validated(input) {
  const record = {}
  for (const field of fields) {
    if (field === 'rating') record[field] = cleanNumber(input[field], field, 5)
    else if (field === 'reviews') record[field] = cleanNumber(input[field], field, 100_000_000)
    else if (field === 'dealUpfront' || field === 'dealMonthly') record[field] = Math.round(cleanNumber(input[field], field, 1_000_000_000) * 100) / 100
    else if (field === 'followUp' || field === 'closedDate') record[field] = cleanDate(input[field])
    else record[field] = cleanText(input[field], field, ({ notes: 4000, website: 500, address: 500, sourceUrl: 500, email: 254, workingHours: 500 })[field] ?? 200)
  }
  if (!record.name) throw new InputError('Enter a business name.')
  record.status ||= statuses[0]
  if (!statuses.includes(record.status)) throw new InputError('Choose a valid status.')
  return record
}

// Resolve hours with the operating system's local timezone. Only interpret a
// small explicit subset of weekly schedules; unknown formats remain unknown.
const weekdayNames = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
const fullDayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function dayIndexes(expression) {
  const days = []
  for (const part of expression.split(',')) {
    const [first, last] = part.trim().split('-').map(day => weekdayNames.indexOf(day))
    if (first < 0 || last === -1) return null
    if (last === undefined) { days.push(first); continue }
    for (let day = first; ; day = (day + 1) % 7) {
      days.push(day)
      if (day === last) break
    }
  }
  return days
}

function time24(hours, minutes) {
  hours = Number(hours); minutes = Number(minutes)
  return (hours < 24 && minutes < 60) || (hours === 24 && minutes === 0) ? hours * 60 + minutes : null
}

function time12(hours, minutes, period) {
  hours = Number(hours); minutes = Number(minutes || 0)
  if (hours < 1 || hours > 12 || minutes >= 60) return null
  return (hours % 12 + (period.toUpperCase() === 'PM' ? 12 : 0)) * 60 + minutes
}

function statusFromIntervals(today, yesterday, minute, known) {
  let closing = false
  for (const [start, end] of today) {
    if (minute >= start && minute < end) {
      if ((start === 0 && end === 1440) || end - minute > 45) return 'open'
      closing = true
    }
  }
  // A range that crosses midnight belongs to its original opening day.
  for (const [, end] of yesterday) {
    if (end > 1440 && minute < end - 1440) {
      if (end - 1440 - minute > 45) return 'open'
      closing = true
    }
  }
  return closing ? 'closing_soon' : known ? 'closed' : 'unknown'
}

export function openingHoursStatus(value, now = new Date()) {
  const text = value?.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim()
  if (!text) return 'unknown'
  if (/^24\/7$/.test(text)) return 'open'
  const schedule = Array.from({ length: 7 }, () => [])
  const known = new Set()
  const add = (day, start, end) => {
    if (start === null || end === null || start === 1440 || start === end) return false
    schedule[day].push([start, end < start ? end + 1440 : end])
    return true
  }
  // OpenStreetMap commonly uses day abbreviations and 24-hour times.
  const osmRules = text.split(';').map(rule => rule.trim()).filter(Boolean)
  const dayPattern = '(?:Su|Mo|Tu|We|Th|Fr|Sa)'
  const osmRule = new RegExp('^(' + dayPattern + '(?:-' + dayPattern + ')?(?:,' + dayPattern + '(?:-' + dayPattern + ')?)*)(?:\\s+)(.*)$')
  let isOsm = true
  for (const rule of osmRules) {
    const parts = osmRule.exec(rule)
    if (!parts) { isOsm = false; break }
    const days = dayIndexes(parts[1])
    for (const day of days) {
      // Duplicate rules can override one another in the full OSM grammar.
      if (known.has(day)) return 'unknown'
      known.add(day)
    }
    if (/^(off|closed)$/.test(parts[2])) continue
    for (const times of parts[2].split(',')) {
      const pair = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(times.trim())
      if (!pair) return 'unknown'
      for (const day of days) {
        if (!add(day, time24(pair[1], pair[2]), time24(pair[3], pair[4]))) return 'unknown'
      }
    }
  }
  const day = now.getDay(), previous = (day + 6) % 7
  const minute = now.getHours() * 60 + now.getMinutes()
  if (isOsm && osmRules.length > 0) return statusFromIntervals(schedule[day], schedule[previous], minute, true)

  // The original CRM stores day-labelled Google-style text. Accept the common
  // explicit 12-hour range or a closed / open-24-hours label.
  for (const key of known) schedule[key] = []
  known.clear()
  for (const segment of text.split('|')) {
    const trimmed = segment.trim()
    const index = fullDayNames.findIndex(name => new RegExp('^' + name.slice(0, 3), 'i').test(trimmed))
    if (index < 0 || known.has(index)) return 'unknown'
    known.add(index)
    if (/closed/i.test(trimmed)) continue
    if (/24\s*hours?|24\/7|always\s*open/i.test(trimmed)) {
      schedule[index].push([0, 1440])
      continue
    }
    const ranges = [...trimmed.matchAll(/(\d{1,2})(?::(\d{2}))?\s*([AP]M)\s*(?:[-–—]|\bto\b)\s*(\d{1,2})(?::(\d{2}))?\s*([AP]M)/gi)]
    if (!ranges.length) return 'unknown'
    for (const pair of ranges) {
      if (!add(index, time12(pair[1], pair[2], pair[3]), time12(pair[4], pair[5], pair[6]))) return 'unknown'
    }
  }
  return statusFromIntervals(schedule[day], schedule[previous], minute, known.has(day))
}

export function createStore(dataDir) {
  mkdirSync(dataDir, { recursive: true })
  const db = new DatabaseSync(join(dataDir, 'leads.sqlite'))
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category TEXT NOT NULL,
      area TEXT NOT NULL, phone TEXT NOT NULL, website TEXT NOT NULL, rating REAL NOT NULL,
      reviews INTEGER NOT NULL, status TEXT NOT NULL, followUp TEXT NOT NULL, notes TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS activities (
      id INTEGER PRIMARY KEY AUTOINCREMENT, leadId INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      type TEXT NOT NULL, note TEXT NOT NULL, createdAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS activities_by_lead ON activities(leadId, id);
  `)
  // Add discovery contact details to workspaces created by the first local version.
  const columns = new Set(db.prepare('PRAGMA table_info(leads)').all().map(column => column.name))
  db.exec('BEGIN')
  try {
    for (const field of ['email', 'address', 'workingHours', 'sourceUrl', 'createdAt', 'closedDate']) {
      if (!columns.has(field)) db.exec("ALTER TABLE leads ADD COLUMN " + field + " TEXT NOT NULL DEFAULT ''")
    }
    for (const field of ['dealUpfront', 'dealMonthly']) {
      if (!columns.has(field)) db.exec("ALTER TABLE leads ADD COLUMN " + field + " REAL NOT NULL DEFAULT 0")
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  const listRows = db.prepare('SELECT leads.*, (SELECT count(*) FROM activities WHERE leadId = leads.id) AS activityCount FROM leads ORDER BY id')
  const findRow = db.prepare('SELECT * FROM leads WHERE id = ?')
  const addRow = db.prepare(`INSERT INTO leads (${fields.join(', ')}, createdAt) VALUES (${fields.map(() => '?').join(', ')}, ?)`)
  const updateRow = db.prepare(`UPDATE leads SET ${fields.map(field => field + ' = ?').join(', ')} WHERE id = ?`)
  const deleteRow = db.prepare('DELETE FROM leads WHERE id = ?')
  const addActivity = db.prepare('INSERT INTO activities (leadId, type, note, createdAt) VALUES (?, ?, ?, ?)')
  const listActivities = db.prepare('SELECT id, type, note, createdAt FROM activities WHERE leadId = ? ORDER BY id DESC')

  function find(id) {
    const lead = findRow.get(id)
    if (!lead) return null
    const activities = listActivities.all(id)
    return { ...lead, score: leadScore(lead), hoursStatus: openingHoursStatus(lead.workingHours), activityCount: activities.length, activities }
  }
  function create(input) {
    const record = validated(input)
    const result = addRow.run(...fields.map(field => record[field]), new Date().toISOString())
    return find(Number(result.lastInsertRowid))
  }
  function change(id, input) {
    const original = findRow.get(id)
    if (!original) return null
    const record = validated({ ...original, ...input })
    updateRow.run(...fields.map(field => record[field]), id)
    return find(id)
  }
  function snapshot() {
    const today = localDate()
    const now = new Date()
    const leads = listRows.all().map(lead => ({ ...lead, score: leadScore(lead), hoursStatus: openingHoursStatus(lead.workingHours, now) }))
    const eligible = leads.filter(lead => lead.status !== 'Won' && lead.status !== 'Closed')
    const bands = [
      { label: 'High', minimum: 70, maximum: 100 },
      { label: 'Medium', minimum: 45, maximum: 69 },
      { label: 'Low', minimum: 0, maximum: 44 }
    ].map(({ label, minimum, maximum }) => {
      const rows = leads.filter(lead => lead.score >= minimum && lead.score <= maximum)
      const won = rows.filter(lead => lead.status === 'Won').length
      return { label, leads: rows.length, won }
    })
    const followUps = eligible.filter(lead => lead.followUp && lead.followUp <= today)
    const followUpPriority = lead => lead.score
      + (['open', 'closing_soon'].includes(lead.hoursStatus) ? 20 : 0)
      + (lead.followUp < today ? 30 : 0) + (lead.status === 'New' ? 10 : 0)
    followUps.sort((left, right) => followUpPriority(right) - followUpPriority(left) || left.followUp.localeCompare(right.followUp))
    const groupedByKey = new Map()
    const duplicates = new Map()
    for (const lead of leads) {
      matchKeys(lead).forEach((value, index) => {
        if (!value) return
        const key = `${index}:${value}`
        const prior = groupedByKey.get(key) ?? []
        for (const match of prior) {
          const pair = `${match.id}:${lead.id}`
          const record = duplicates.get(pair) ?? { left: match.id, right: lead.id, reasons: [] }
          record.reasons.push(index === 0 ? 'business name' : 'phone')
          duplicates.set(pair, record)
        }
        prior.push(lead)
        groupedByKey.set(key, prior)
      })
    }
    const activity = db.prepare(`SELECT
      count(CASE WHEN date(createdAt, 'localtime') = date('now', 'localtime') THEN 1 END) AS today,
      count(CASE WHEN date(createdAt, 'localtime') BETWEEN date('now', 'localtime', '-6 days') AND date('now', 'localtime') THEN 1 END) AS week
      FROM activities`).get()
    return { leads, bands, followUps: followUps.map(lead => lead.id), duplicates: Array.from(duplicates.values()), activity }
  }
  function activity(id, input) {
    if (!findRow.get(id)) return null
    const type = cleanText(input.type, 'Activity type')
    const note = cleanText(input.note, 'Activity note', 2000)
    if (!activityTypes.includes(type) || !note) throw new InputError('Choose an activity type and write a note.')
    addActivity.run(id, type, note, new Date().toISOString())
    return find(id)
  }
  function merge(keep, remove) {
    if (keep === remove) throw new InputError('Choose two different records.')
    if (!findRow.get(keep) || !findRow.get(remove)) return null
    db.exec('BEGIN')
    try {
      db.prepare('UPDATE activities SET leadId = ? WHERE leadId = ?').run(keep, remove)
      deleteRow.run(remove)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return find(keep)
  }
  function seed() {
    if (db.prepare('SELECT count(*) AS count FROM leads').get().count) throw new InputError('Demo contacts can only be added to an empty workspace.')
    db.exec('BEGIN')
    try {
      const lead = create({ name: 'Example Coffee Lab', category: 'Cafe', area: 'Sample District', rating: 4.8, reviews: 94, status: 'Contacted', followUp: localDate() })
      activity(lead.id, { type: 'Note', note: 'Fictional demo contact. Prepare a sample proposal.' })
      create({ name: 'Example Bicycle Studio', category: 'Retail', area: 'Sample District', rating: 3.7, reviews: 21, status: 'New', website: 'bicycles.example' })
      create({ name: 'Example Print Workshop', category: 'Services', area: 'Sample District', rating: 4.6, reviews: 61, status: 'Won', website: 'printing.example' })
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return snapshot()
  }

  function csvExport() {
    const columns = ['id', ...fields, 'createdAt', 'score', 'activityCount']
    const escapeCell = value => {
      let text = String(value ?? '')
      // Spreadsheet software may interpret even quoted CSV cells as formulas.
      if (/^[\s\uFEFF]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text
      return '"' + text.replaceAll('"', '""') + '"'
    }
    const rows = snapshot().leads
    return [columns.map(escapeCell).join(','), ...rows.map(lead => columns.map(column => escapeCell(lead[column])).join(','))].join('\r\n') + '\r\n'
  }

  return {
    csvExport, snapshot, find, create, change, merge, activity, seed,
    remove: id => Boolean(deleteRow.run(id).changes),
    close: () => db.close()
  }
}
