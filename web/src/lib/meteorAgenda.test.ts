// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { useDatabase } from './db'
import { viewerZone } from './dates'
import { daySummary, fireLabel, monthDays, moveMonth, nextReminders, schedule, weekDays } from './meteorAgenda'
import type { Reminder, Task } from './types'
import { resolveStartView, setStartView } from './views'

const day = '2026-12-16'
const task = (id: string, fields: Partial<Task>) => ({
  id, title: id, labels: [], position: 0, completed_at: null, due: null, ...fields,
} as Task)
const zone = viewerZone()
const noon = new Date(2026, 11, 16, 12).getTime()

describe('Meteor phone agenda', () => {
  it('keeps a saved start view ahead of the owner phone fallback, without changing desktop defaults', async () => {
    useDatabase('meteor-start-' + Date.now())
    expect(await resolveStartView('today')).toMatchObject({ view: 'today' })
    expect(await resolveStartView()).toMatchObject({ view: 'inbox' })
    await setStartView('inbox')
    expect(await resolveStartView('today')).toMatchObject({ view: 'inbox' })
    await setStartView('upcoming')
    expect(await resolveStartView('today')).toMatchObject({ view: 'upcoming' })
  })

  it('starts weeks on Monday and handles year boundaries, leap months and end-of-month dates', () => {
    expect(weekDays('2027-01-01')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'])
    expect(monthDays('2024-02-18')).toContain('2024-02-29')
    expect(monthDays('2026-03-14')).toHaveLength(42)
    expect(moveMonth('2026-12-31', 1)).toBe('2027-01-31')
    expect(moveMonth('2024-03-31', -1)).toBe('2024-02-29')
  })

  it('orders appointments, retains undated items by label, and counts a completion only on its own day', () => {
    const rows = [
      task('课题', { due: { date: day, time: '15:00' } }),
      task('无日期', { labels: ['a'] }),
      task('全天', { due: { date: day } }),
      task('截止', { deadline: '2026-12-14' }),
      task('原定明天', { completed_at: noon, due: { date: '2026-12-17' } }),
      task('早餐', { due: { date: day, time: '08:00' }, labels: ['a'] }),
    ]
    const result = schedule(rows, day, day, zone, false)
    expect(result.open.map(r => r.task.id)).toEqual(['截止', '早餐', '课题', '全天'])
    expect(result.done.map(r => r.task.id)).toEqual(['原定明天'])
    expect(result.open[0]).toMatchObject({ deadline: true, late: true })
    expect(result.marked.has('2026-12-17')).toBe(false)
    expect(schedule(rows, '2026-12-17', day, zone, false).done).toHaveLength(0)
    expect(schedule(rows, day, day, zone, true, 'a').open.map(r => r.task.id)).toEqual(['早餐', '无日期'])
    expect(daySummary(result.open, new Map(), day, day, zone, noon)).toContain('1 项已逾期')
  })

  it('converts absolute dates across midnight and picks only the next live reminder, preferring an alarm at a tie', () => {
    const clock = Date.parse('2026-12-16T16:15:00Z')
    const event = task('开题', { due: { date: '2026-12-17', time: '00:15', tz: 'Asia/Shanghai' } })
    const ny = schedule([event], day, '2026-12-15', 'America/New_York', false)
    expect(ny.open[0]).toMatchObject({ date: day, time: '11:15' })
    const fire = clock - 30 * 60000
    const reminder = (r: Partial<Reminder>) => ({ task_id: '开题', fire_at: fire, delivered_at: null, dismissed_at: null, ...r } as Reminder)
    const urgent = reminder({ urgent: true })
    const pending = nextReminders([reminder({ fire_at: fire - 1000, deleted_at: fire }), reminder({ fire_at: fire - 2000, delivered_at: fire }),
      reminder({ fire_at: fire - 500, dismissed_at: fire }), reminder({ fire_at: fire - 50000 }), reminder({}), urgent,
      reminder({ fire_at: fire + 1 })], fire - 3000)
    expect(pending.get('开题')).toBe(urgent)
    expect(fireLabel(urgent, '2026-12-17', 'Asia/Shanghai')).toBe('12月16日 23:45 闹钟')
    expect(nextReminders([urgent], fire + 1).size).toBe(0)
  })
})
