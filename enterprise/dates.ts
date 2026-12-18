import { DateTime } from 'luxon'
import { bad } from './core.js'
import type { Database } from './database.js'
export const unix = () => Math.floor(Date.now() / 1000)
export function localDate(text: string, zone = 'utc'): DateTime {
  const date =
    text === 'now'
      ? DateTime.now().setZone(zone)
      : text === '+1 hour'
        ? DateTime.now().setZone(zone).plus({ hours: 1 })
        : DateTime.fromISO(text.replace(' ', 'T'), { zone })
  if (!date.isValid) bad('Choose a valid date and time.')
  return date
}
export function shiftDate(date: DateTime, part: string) {
  if (part === 'next Monday') return date.plus({ days: 8 - date.weekday })
  if (part === '+1 week') return date.plus({ weeks: 1 })
  if (part === '+1 day') return date.plus({ days: 1 })
  if (part === '+1 hour') return date.plus({ hours: 1 })
  const match = /^(today|tomorrow) (\d\d):(\d\d)/.exec(part) ?? bad('Choose a valid time.')
  return date
    .plus({ days: match[1] === 'today' ? 0 : 1 })
    .set({ hour: Number(match[2]), minute: Number(match[3]), second: 0, millisecond: 0 })
}
export function dateString(format: string, seconds = unix()) {
  const d = DateTime.fromSeconds(seconds, { zone: 'utc' })
  if (format === 'N') return String(d.weekday)
  if (format === 'w') return String(d.weekday % 7)
  if (format === 'Y-m-d') return d.toISODate()!
  return d.toISO({ suppressMilliseconds: true })!
}
export function timestamp(text: string) {
  if (typeof text !== 'string' || !text) return NaN
  const base = text
    .replace(' UTC', 'Z')
    .replace(/ \+2 days$/, '')
    .replace(' ', 'T')
  const d = DateTime.fromISO(base, { zone: 'utc' })
  return d.toUnixInteger() + (text.endsWith(' +2 days') ? 172800 : 0)
}
export async function payDate(db: Database, days = 0): Promise<string> {
  const zone = (await db.value('SELECT time_zone FROM company LIMIT 1')) || 'UTC'
  return localDate('now', zone).plus({ days }).toISODate()!
}
