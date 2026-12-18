import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

export const statuses = ['New', 'Contacted', 'Replied', 'Won', 'Closed']
export const activityTypes = ['Note', 'Call', 'Email', 'Meeting']

export class InputError extends Error {}

const fields = ['name', 'category', 'area', 'phone', 'email', 'website', 'address', 'workingHours', 'sourceUrl', 'rating', 'reviews', 'status', 'followUp', 'notes']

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
    else if (field === 'followUp') record[field] = cleanDate(input[field])
    else record[field] = cleanText(input[field], field, ({ notes: 4000, website: 500, address: 500, sourceUrl: 500, email: 254, workingHours: 500 })[field] ?? 200)
  }
  if (!record.name) throw new InputError('Enter a business name.')
  record.status ||= statuses[0]
  if (!statuses.includes(record.status)) throw new InputError('Choose a valid status.')
  return record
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
    for (const field of ['email', 'address', 'workingHours', 'sourceUrl']) {
      if (!columns.has(field)) db.exec("ALTER TABLE leads ADD COLUMN " + field + " TEXT NOT NULL DEFAULT ''")
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  const listRows = db.prepare('SELECT * FROM leads ORDER BY id')
  const findRow = db.prepare('SELECT * FROM leads WHERE id = ?')
  const addRow = db.prepare(`INSERT INTO leads (${fields.join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`)
  const updateRow = db.prepare(`UPDATE leads SET ${fields.map(field => field + ' = ?').join(', ')} WHERE id = ?`)
  const deleteRow = db.prepare('DELETE FROM leads WHERE id = ?')
  const addActivity = db.prepare('INSERT INTO activities (leadId, type, note, createdAt) VALUES (?, ?, ?, ?)')
  const listActivities = db.prepare('SELECT id, type, note, createdAt FROM activities WHERE leadId = ? ORDER BY id DESC')

  function find(id) {
    const lead = findRow.get(id)
    return lead ? { ...lead, score: leadScore(lead), activities: listActivities.all(id) } : null
  }
  function create(input) {
    const record = validated(input)
    const result = addRow.run(...fields.map(field => record[field]))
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
    const leads = listRows.all().map(lead => ({ ...lead, score: leadScore(lead) }))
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
    const followUpPriority = lead => lead.score + (lead.followUp < today ? 30 : 0) + (lead.status === 'New' ? 10 : 0)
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
    return { leads, bands, followUps: followUps.map(lead => lead.id), duplicates: Array.from(duplicates.values()) }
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

  return {
    snapshot, find, create, change, merge, activity, seed,
    remove: id => Boolean(deleteRow.run(id).changes),
    close: () => db.close()
  }
}
