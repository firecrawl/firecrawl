import { createHash } from 'node:crypto'

export interface RawEvent {
  title?: string
  start?: string
  end?: string
  location?: string
  description?: string
  url?: string
}

export interface CalendarEvent {
  title: string
  start: Date
  end?: Date
  location?: string
  description?: string
  url?: string
}

export interface SkippedEvent {
  event: RawEvent
  reason: string
}

export interface NormalizeResult {
  events: CalendarEvent[]
  skipped: SkippedEvent[]
  duplicates: number
}

export interface NormalizeOptions {
  timeZone: string
}

export interface BuildOptions {
  now?: Date
}

export type ParsedDate = { date: Date } | { error: string }

interface WallTime {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

function zonedParts(date: Date, timeZone: string): WallTime {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  const parts: Record<string, number> = {}
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value)
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
  }
}

function zoneOffsetMs(date: Date, timeZone: string): number {
  const parts = zonedParts(date, timeZone)
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  )
  return asUtc - Math.floor(date.getTime() / 1000) * 1000
}

function sameWallTime(parts: WallTime, wall: WallTime): boolean {
  return (
    parts.year === wall.year &&
    parts.month === wall.month &&
    parts.day === wall.day &&
    parts.hour === wall.hour &&
    parts.minute === wall.minute &&
    parts.second === wall.second
  )
}

function isValidWallTime(wall: WallTime): boolean {
  if (
    wall.year < 1000 ||
    wall.month < 1 ||
    wall.month > 12 ||
    wall.day < 1 ||
    wall.day > 31 ||
    wall.hour > 23 ||
    wall.minute > 59 ||
    wall.second > 59
  ) {
    return false
  }
  const check = new Date(
    Date.UTC(
      wall.year,
      wall.month - 1,
      wall.day,
      wall.hour,
      wall.minute,
      wall.second
    )
  )
  return (
    check.getUTCFullYear() === wall.year &&
    check.getUTCMonth() === wall.month - 1 &&
    check.getUTCDate() === wall.day
  )
}

function offsetFromText(text: string): number | null {
  if (text === 'Z') return 0
  const sign = text.startsWith('-') ? -1 : 1
  const digits = text.slice(1).replace(':', '')
  const hours = Number(digits.slice(0, 2))
  const minutes = Number(digits.slice(2, 4))
  if (hours > 23 || minutes > 59) return null
  return sign * (hours * 60 + minutes) * 60 * 1000
}

function localWallTimeToUtc(
  wall: WallTime,
  timeZone: string
): ParsedDate {
  const guess = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second
  )
  const firstOffset = zoneOffsetMs(new Date(guess), timeZone)
  let utcMs = guess - firstOffset
  const secondOffset = zoneOffsetMs(new Date(utcMs), timeZone)
  if (secondOffset !== firstOffset) {
    utcMs = guess - secondOffset
  }
  const roundTrip = zonedParts(new Date(utcMs), timeZone)
  if (!sameWallTime(roundTrip, wall)) {
    return { error: `nonexistent local time in ${timeZone}` }
  }
  for (const delta of [3600000, -3600000]) {
    const neighbor = zonedParts(new Date(utcMs + delta), timeZone)
    if (sameWallTime(neighbor, wall)) {
      return { error: `ambiguous local time in ${timeZone}` }
    }
  }
  return { date: new Date(utcMs) }
}

export function parseEventDate(value: string, timeZone: string): ParsedDate {
  const text = value.trim()
  if (!text) return { error: 'missing date' }
  if (DATE_ONLY_PATTERN.test(text)) {
    return { error: 'date has no time of day' }
  }
  const match = DATE_TIME_PATTERN.exec(text)
  if (!match) return { error: 'unrecognized date format' }
  if (!isValidTimeZone(timeZone)) {
    return { error: `invalid time zone: ${timeZone}` }
  }
  const wall: WallTime = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: match[6] ? Number(match[6]) : 0,
  }
  if (!isValidWallTime(wall)) {
    return { error: 'invalid calendar date' }
  }
  const offsetText = match[7]
  if (offsetText) {
    const offset = offsetFromText(offsetText)
    if (offset === null) return { error: 'invalid UTC offset' }
    const utcMs =
      Date.UTC(
        wall.year,
        wall.month - 1,
        wall.day,
        wall.hour,
        wall.minute,
        wall.second
      ) - offset
    return { date: new Date(utcMs) }
  }
  return localWallTimeToUtc(wall, timeZone)
}

export function formatUtc(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0')
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  const hour = String(date.getUTCHours()).padStart(2, '0')
  const minute = String(date.getUTCMinutes()).padStart(2, '0')
  const second = String(date.getUTCSeconds()).padStart(2, '0')
  return `${year}${month}${day}T${hour}${minute}${second}Z`
}

export function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
}

export function foldLine(line: string): string {
  if (Buffer.byteLength(line, 'utf8') <= 75) return line
  const chunks: string[] = []
  let current = ''
  let currentBytes = 0
  let limit = 75
  for (const char of line) {
    const charBytes = Buffer.byteLength(char, 'utf8')
    if (currentBytes + charBytes > limit) {
      chunks.push(current)
      current = ''
      currentBytes = 0
      limit = 74
    }
    current += char
    currentBytes += charBytes
  }
  if (current) chunks.push(current)
  return chunks.map((chunk, index) => (index === 0 ? chunk : ` ${chunk}`)).join('\r\n')
}

export function eventUid(event: CalendarEvent): string {
  const key = [
    event.title.trim(),
    event.start.toISOString(),
    event.url?.trim() ?? '',
  ].join('\u0000')
  const hash = createHash('sha256').update(key).digest('hex').slice(0, 24)
  return `${hash}@events-to-ics`
}

export function normalizeEvents(
  rawEvents: RawEvent[],
  options: NormalizeOptions
): NormalizeResult {
  const events: CalendarEvent[] = []
  const skipped: SkippedEvent[] = []
  const seen = new Set<string>()
  let duplicates = 0

  for (const raw of rawEvents) {
    const title = raw.title?.trim()
    if (!title) {
      skipped.push({ event: raw, reason: 'missing title' })
      continue
    }
    if (!raw.start?.trim()) {
      skipped.push({ event: raw, reason: 'missing start date' })
      continue
    }
    const start = parseEventDate(raw.start, options.timeZone)
    if ('error' in start) {
      skipped.push({ event: raw, reason: `start: ${start.error}` })
      continue
    }

    let end: Date | undefined
    if (raw.end?.trim()) {
      const parsedEnd = parseEventDate(raw.end, options.timeZone)
      if ('error' in parsedEnd) {
        skipped.push({ event: raw, reason: `end: ${parsedEnd.error}` })
        continue
      }
      if (parsedEnd.date.getTime() < start.date.getTime()) {
        skipped.push({ event: raw, reason: 'end is before start' })
        continue
      }
      end = parsedEnd.date
    }

    const event: CalendarEvent = {
      title,
      start: start.date,
      end,
      location: raw.location?.trim() || undefined,
      description: raw.description?.trim() || undefined,
      url: raw.url?.trim() || undefined,
    }
    const uid = eventUid(event)
    if (seen.has(uid)) {
      duplicates += 1
      continue
    }
    seen.add(uid)
    events.push(event)
  }

  events.sort((a, b) => a.start.getTime() - b.start.getTime())
  return { events, skipped, duplicates }
}

export function buildIcs(
  events: CalendarEvent[],
  options: BuildOptions = {}
): string {
  const now = options.now ?? new Date()
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Firecrawl//events-to-ics//EN',
    'CALSCALE:GREGORIAN',
  ]

  for (const event of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${eventUid(event)}`,
      `DTSTAMP:${formatUtc(now)}`,
      `DTSTART:${formatUtc(event.start)}`
    )
    if (event.end) lines.push(`DTEND:${formatUtc(event.end)}`)
    lines.push(`SUMMARY:${escapeText(event.title)}`)
    if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`)
    if (event.description) {
      lines.push(`DESCRIPTION:${escapeText(event.description)}`)
    }
    if (event.url) lines.push(`URL:${event.url.replace(/[\r\n]/g, '')}`)
    lines.push('END:VEVENT')
  }

  lines.push('END:VCALENDAR')
  return lines.map(foldLine).join('\r\n') + '\r\n'
}
