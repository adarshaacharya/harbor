/**
 * Open times for a service. Ways it could go wrong: slots in UTC instead of the shop's own clock (Kathmandu is
 * UTC+05:45); a slot that runs past closing; one overlapping a booking; a closed day with slots; times already gone.
 */
import { openSlots, shopTime } from '@harbor/shared'
import { expect, it } from 'vitest'

const TZ = 'Asia/Kathmandu'
const day = { open: true, from: '10:00', to: '12:00' }
const closed = { open: false, from: '10:00', to: '18:00' }
const hours = { mon: day, tue: day, wed: day, thu: day, fri: day, sat: closed, sun: closed }
const local = (clock: string, d = '2026-11-23') => shopTime(d, clock, TZ)

it('reads clock times in the shop’s time zone', () => {
  expect(local('10:00').toISOString()).toBe('2026-11-23T04:15:00.000Z')
})

it('offers times that fit before closing, skipping booked ones and closed days', () => {
  const slots = openSlots({
    hours,
    timezone: TZ,
    durationMinutes: 60,
    busy: [{ start: local('10:30'), end: local('11:00') }],
    // Monday morning, before opening, to Sunday.
    from: local('08:00'),
    until: local('23:00', '2026-11-29'),
  })
  const monday = slots.filter((s) => s.getTime() < local('23:00').getTime())
  // 10:00 overlaps the 10:30 booking, 10:30 is booked, 11:00–12:00 fits; 11:30 would run past 12:00.
  expect(monday.map((s) => s.toISOString())).toEqual([local('11:00').toISOString()])
  // Saturday and Sunday are closed.
  expect(slots.some((s) => s.getTime() >= local('00:00', '2026-11-28').getTime())).toBe(false)
})

it('never offers a time that has already gone', () => {
  const slots = openSlots({
    hours,
    timezone: TZ,
    durationMinutes: 30,
    busy: [],
    from: local('11:10'),
    until: local('12:00'),
  })
  expect(slots.map((s) => s.toISOString())).toEqual([local('11:30').toISOString()])
})
