import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  buildIcs,
  escapeText,
  eventUid,
  foldLine,
  formatUtc,
  normalizeEvents,
  parseEventDate,
  type CalendarEvent,
} from './ics.js'

function parse(value: string, timeZone: string): Date {
  const result = parseEventDate(value, timeZone)
  if ('error' in result) throw new Error(result.error)
  return result.date
}

function parseError(value: string, timeZone: string): string {
  const result = parseEventDate(value, timeZone)
  if (!('error' in result)) throw new Error('expected a parse error')
  return result.error
}

describe('escapeText', () => {
  it('escapes backslashes, commas, semicolons and newlines', () => {
    const input = 'Workshop: "A, B"; C\\D\nSecond line\r\nThird'
    assert.equal(
      escapeText(input),
      'Workshop: "A\\, B"\\; C\\\\D\\nSecond line\\nThird'
    )
  })

  it('drops control characters that are not allowed in text values', () => {
    assert.equal(escapeText('A\u0000B\u0007C\tD'), 'ABC\tD')
  })
})

describe('foldLine', () => {
  it('folds a long line at 75 octets with a leading space', () => {
    const line = `SUMMARY:${'a'.repeat(100)}`
    const folded = foldLine(line)
    const parts = folded.split('\r\n')
    assert.equal(parts.length, 2)
    assert.equal(Buffer.byteLength(parts[0], 'utf8'), 75)
    assert.ok(parts[1].startsWith(' '))
    assert.ok(Buffer.byteLength(parts[1], 'utf8') <= 75)
    assert.equal(folded.replace(/\r\n /g, ''), line)
  })

  it('does not split multi-byte characters', () => {
    const line = `DESCRIPTION:${'🎉'.repeat(30)}`
    const folded = foldLine(line)
    const parts = folded.split('\r\n')
    assert.ok(parts.length > 1)
    for (const part of parts) {
      assert.ok(Buffer.byteLength(part, 'utf8') <= 75)
      assert.ok(!part.includes('\uFFFD'))
    }
    assert.equal(folded.replace(/\r\n /g, ''), line)
  })

  it('leaves short lines untouched', () => {
    assert.equal(foldLine('SUMMARY:Short'), 'SUMMARY:Short')
  })
})

describe('parseEventDate', () => {
  it('converts local times using the given time zone', () => {
    assert.equal(
      parse('2026-07-14T18:00', 'America/New_York').toISOString(),
      '2026-07-14T22:00:00.000Z'
    )
    assert.equal(
      parse('2026-01-15 18:00', 'America/New_York').toISOString(),
      '2026-01-15T23:00:00.000Z'
    )
    assert.equal(
      parse('2026-07-14T18:00', 'Asia/Karachi').toISOString(),
      '2026-07-14T13:00:00.000Z'
    )
  })

  it('keeps explicit UTC offsets and UTC timestamps', () => {
    assert.equal(
      parse('2026-07-14T18:00:00+02:00', 'UTC').toISOString(),
      '2026-07-14T16:00:00.000Z'
    )
    assert.equal(
      parse('2026-07-14T18:00:00Z', 'America/New_York').toISOString(),
      '2026-07-14T18:00:00.000Z'
    )
  })

  it('rejects missing times, invalid dates and unparseable strings', () => {
    assert.equal(
      parseError('2026-07-14', 'UTC'),
      'date has no time of day'
    )
    assert.equal(
      parseError('2026-02-30T10:00', 'UTC'),
      'invalid calendar date'
    )
    assert.equal(
      parseError('next Tuesday at noon', 'UTC'),
      'unrecognized date format'
    )
  })

  it('rejects nonexistent and ambiguous local times around DST', () => {
    assert.equal(
      parseError('2026-03-08T02:30', 'America/New_York'),
      'nonexistent local time in America/New_York'
    )
    assert.equal(
      parseError('2026-11-01T01:30', 'America/New_York'),
      'ambiguous local time in America/New_York'
    )
  })
})

describe('formatUtc', () => {
  it('formats a UTC timestamp for iCalendar', () => {
    assert.equal(
      formatUtc(new Date('2026-07-14T16:05:09Z')),
      '20260714T160509Z'
    )
  })
})

describe('eventUid', () => {
  it('is stable for the same event and changes with the event details', () => {
    const base: CalendarEvent = {
      title: 'Community Meetup',
      start: new Date('2026-07-14T22:00:00Z'),
      url: 'https://example.com/events/meetup',
    }
    const same = { ...base }
    const later = {
      ...base,
      start: new Date('2026-07-15T22:00:00Z'),
    }
    const renamed = { ...base, title: 'Community Meetup 2' }
    assert.equal(eventUid(base), eventUid(same))
    assert.notEqual(eventUid(base), eventUid(later))
    assert.notEqual(eventUid(base), eventUid(renamed))
    assert.match(eventUid(base), /^[0-9a-f]{24}@events-to-ics$/)
  })
})

describe('normalizeEvents', () => {
  it('skips missing and ambiguous dates with reasons', () => {
    const result = normalizeEvents(
      [
        { title: 'No start' },
        { title: 'No time', start: '2026-07-14' },
        { title: 'Bad date', start: '2026-02-30T10:00' },
        { title: 'DST gap', start: '2026-03-08T02:30' },
        {
          title: 'Backwards',
          start: '2026-07-14T18:00Z',
          end: '2026-07-14T17:00Z',
        },
      ],
      { timeZone: 'America/New_York' }
    )
    assert.equal(result.events.length, 0)
    assert.deepEqual(
      result.skipped.map((item) => item.reason),
      [
        'missing start date',
        'start: date has no time of day',
        'start: invalid calendar date',
        'start: nonexistent local time in America/New_York',
        'end is before start',
      ]
    )
  })

  it('drops duplicates and sorts events by start time', () => {
    const raw = [
      {
        title: 'Late Show',
        start: '2026-07-14T20:00:00Z',
        url: 'https://example.com/events/late',
      },
      {
        title: 'Early Show',
        start: '2026-07-14T10:00:00Z',
        url: 'https://example.com/events/early',
      },
      {
        title: 'Late Show',
        start: '2026-07-14T20:00:00Z',
        url: 'https://example.com/events/late',
      },
    ]
    const result = normalizeEvents(raw, { timeZone: 'UTC' })
    assert.equal(result.events.length, 2)
    assert.equal(result.duplicates, 1)
    assert.deepEqual(
      result.events.map((event) => event.title),
      ['Early Show', 'Late Show']
    )
  })
})

describe('buildIcs', () => {
  it('writes a CRLF calendar with escaped values and UTC timestamps', () => {
    const event: CalendarEvent = {
      title: 'Design, Build; Ship',
      start: new Date('2026-07-14T22:00:00Z'),
      end: new Date('2026-07-15T00:00:00Z'),
      location: 'Room 1, Floor 2',
      description: 'Line one\nLine two',
      url: 'https://example.com/events/1',
    }
    const ics = buildIcs([event], {
      now: new Date('2026-01-01T00:00:00Z'),
    })
    assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'))
    assert.ok(ics.endsWith('END:VCALENDAR\r\n'))
    assert.ok(!/[^\r]\n/.test(ics))
    assert.ok(ics.includes('DTSTAMP:20260101T000000Z'))
    assert.ok(ics.includes('DTSTART:20260714T220000Z'))
    assert.ok(ics.includes('DTEND:20260715T000000Z'))
    assert.ok(ics.includes('SUMMARY:Design\\, Build\\; Ship'))
    assert.ok(ics.includes('LOCATION:Room 1\\, Floor 2'))
    assert.ok(ics.includes('DESCRIPTION:Line one\\nLine two'))
    assert.ok(ics.includes('URL:https://example.com/events/1'))
    assert.ok(ics.includes(`UID:${eventUid(event)}`))
  })

  it('omits DTEND when an event has no end time', () => {
    const ics = buildIcs(
      [
        {
          title: 'Open Mic',
          start: new Date('2026-07-14T22:00:00Z'),
        },
      ],
      { now: new Date('2026-01-01T00:00:00Z') }
    )
    assert.ok(!ics.includes('DTEND:'))
  })
})
