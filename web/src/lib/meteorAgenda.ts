// Phone agenda selectors. Keep all time conversions and reminder eligibility in
// the same clock and task model as the regular views. Never schedule from here.
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './db'
import { addDaysISO, daysInMonth, instantToLocalDue, localDueOf, logicalDay } from './dates'
import { rangeProjectionCap } from './meteorRecurrence'
import { occurrencesInRange } from './occurrences'
import { isDelivered, isDismissed } from './reminderTime'
import { inToday, upcomingDate } from './views'
import type { Reminder, Task } from './types'

export const weekNames = ['一', '二', '三', '四', '五', '六', '日']
export const dayIndex = (day: string) => (new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7
export const compactDate = (day: string) => Number(day.slice(5, 7)) + '月' + Number(day.slice(8)) + '日'
export function relativeDay(day: string, today: string) {
  if (day === today) return '今天'
  if (day === addDaysISO(today, 1)) return '明天'
  if (day === addDaysISO(today, -1)) return '昨天'
  return compactDate(day)
}

export function weekDays(day: string): string[] {
  const n = dayIndex(day)
  return weekNames.map((_, i) => addDaysISO(day, i - n))
}

export function monthDays(day: string): string[] {
  const first = day.slice(0, 7) + '-01'
  const n = dayIndex(first)
  const size = daysInMonth(Number(first.slice(0, 4)), Number(first.slice(5, 7)))
  return Array.from({ length: Math.ceil((n + size) / 7) * 7 }, (_, i) => addDaysISO(first, i - n))
}

export function moveMonth(day: string, by: -1 | 1) {
  const first = day.slice(0, 7) + '-01'
  const next = addDaysISO(first, by === 1 ? 32 : -1).slice(0, 7)
  const limit = daysInMonth(Number(next.slice(0, 4)), Number(next.slice(5, 7)))
  return next + '-' + String(Math.min(Number(day.slice(-2)), limit)).padStart(2, '0')
}

export function setYearMonth(day: string, year: number, month: number) {
  const y = Math.min(2100, Math.max(1900, Math.trunc(year)))
  const m = Math.min(12, Math.max(1, Math.trunc(month)))
  const limit = daysInMonth(y, m)
  const d = Math.min(Number(day.slice(8, 10)) || 1, limit)
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

const colors = new Map([['科研', '#497efa'], ['教学', '#9565dc'], ['工作', '#ee8243'], ['学习', '#d6962d'], ['生活', '#18a78e'], ['其他', '#8293ad']])
export const categoryColor = (tag: string) => colors.get(tag) || '#6686c2'

export type AgendaRow = { task: Task; date: string | null; time: string; late: boolean; deadline: boolean; projected?: boolean }
export function schedule(tasks: readonly Task[], day: string, today: string, zone: string, list: boolean, label?: string) {
  const open: AgendaRow[] = [], done: AgendaRow[] = []
  const marked = new Set<string>()
  const visibleMonthDates = monthDays(day)
  const markFrom = visibleMonthDates[0]
  const markTo = visibleMonthDates[visibleMonthDates.length - 1]
  const markCap = rangeProjectionCap(markFrom, markTo)
  const seenOpenOnDay = new Set<string>()
  for (const task of tasks) {
    if (task.deleted_at || task.skipped) continue
    const due = localDueOf(task.due, zone)
    const date = due?.date ?? upcomingDate(task, today)
    if (!task.completed_at && date) marked.add(date)
    if (task.deadline && !task.completed_at) marked.add(task.deadline)
    if (list && label && !task.labels.includes(label)) continue
    // Project future dates of active repeating tasks onto the date strip and future-day view.
    if (!task.completed_at && task.recurrence && !task.series_id && task.due) {
      const { projections } = occurrencesInRange(task, tasks, today, markFrom, markTo, zone, markCap)
      for (const proj of projections) {
        marked.add(proj.date)
        if (!list && day > today && proj.date === day && date !== day && task.deadline !== day && !seenOpenOnDay.has(task.id)) {
          seenOpenOnDay.add(task.id)
          open.push({ task, date: proj.date, time: proj.time ?? due?.time ?? '', late: false, deadline: false, projected: true })
        }
      }
    }
    // Show completed work on its completion day. The list's completed section
    // includes all matching completions, independent of their original due date.
    const completed = task.completed_at ? logicalDay(task.completed_at) : null
    if (!list && (completed ? completed !== day : day === today ? !inToday(task, day) : date !== day && task.deadline !== day)) continue
    if (!completed && seenOpenOnDay.has(task.id)) continue
    const deadline = !!task.deadline && (!due || (date !== day && task.deadline === day) || (task.deadline < today && task.deadline < due.date))
    const anchor = deadline ? task.deadline ?? null : date
    const late = !completed && !!anchor && anchor < today
    const row = { task, date: anchor, time: deadline ? '' : due?.time || '', late, deadline }
    if (completed) done.push(row)
    else {
      seenOpenOnDay.add(task.id)
      open.push(row)
    }
  }
  open.sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || (a.time || '24:00').localeCompare(b.time || '24:00') || a.task.position - b.task.position)
  done.sort((a, b) => (b.task.completed_at || 0) - (a.task.completed_at || 0))
  return { open, done, marked }
}

export function nextReminders(rows: readonly Reminder[], now: number) {
  const next = new Map<string, Reminder>()
  for (const r of rows) {
    if (r.deleted_at || r.fire_at == null || r.fire_at < now || isDelivered(r) || isDismissed(r)) continue
    const before = next.get(r.task_id)
    if (!before || r.fire_at < (before.fire_at ?? Infinity) || (r.fire_at === before.fire_at && r.urgent)) next.set(r.task_id, r)
  }
  return next
}

const noReminders: Reminder[] = []
export function useAgendaReminders(ids: string[]) {
  return useLiveQuery(() => ids.length ? db.reminders.where('task_id').anyOf(ids).toArray() : noReminders, [ids], noReminders)
}

export function fireLabel(r: Reminder, day: string | null, zone: string) {
  if (r.fire_at == null) return ''
  const fire = instantToLocalDue(r.fire_at, zone)
  const prefix = day === fire.date ? '' : compactDate(fire.date) + ' '
  return prefix + fire.time + (r.urgent ? ' 闹钟' : ' 提醒')
}

export function daySummary(rows: AgendaRow[], next: Map<string, Reminder>, day: string, today: string, zone: string, now: number) {
  const start = day === today ? '今天还有 ' : ''
  if (!rows.length) return day === today ? '今天没有待办。想起什么，随时记下来。' : '这一天还没有安排。'
  const clock = instantToLocalDue(now, zone).time
  const first = rows.find(r => r.date === day && r.time && r.time >= clock)
  const late = day === today ? rows.filter(r => r.late).length : 0
  const prefix = start + rows.length + ' 项安排。'
  if (late) return prefix + '其中 ' + late + ' 项已逾期，点开可以改期。'
  const alarm = rows.find(r => next.get(r.task.id)?.urgent)
  if (alarm) return prefix + '「' + alarm.task.title + '」已设 ' + fireLabel(next.get(alarm.task.id)!, day, zone) + '。'
  const item = day === today ? first : rows[0]
  if (item) return prefix + (item.time ? item.time + ' ' : '') + item.task.title + '。'
  return prefix + '点开查看日程。'
}

// A task whose only hard date is a deadline deserves an action, even on an
// empty Today. Never offer to overwrite an existing schedule or duplicate Today.
export function horizon(tasks: readonly Task[], today: string, zone: string) {
  const tomorrow = addDaysISO(today, 1)
  const last = addDaysISO(today, 7)
  const deadlines: AgendaRow[] = [], upcoming: AgendaRow[] = []
  for (const task of tasks) {
    if (task.completed_at || task.deleted_at || task.skipped) continue
    const due = localDueOf(task.due, zone)
    if (inToday(task, today)) {
      // For repeating tasks currently due today, show their next single projected occurrence in the next 7 days.
      if (task.recurrence && !task.series_id && task.due) {
        const { projections } = occurrencesInRange(task, tasks, today, tomorrow, last, zone, rangeProjectionCap(tomorrow, last))
        if (projections.length > 0) {
          const nextProj = projections[0]
          upcoming.push({ task, date: nextProj.date, time: nextProj.time ?? due?.time ?? '', deadline: false, late: false, projected: true })
        }
      }
      continue
    }
    const deadline = task.deadline
    if (deadline && deadline > today && deadline <= last && (!due || deadline < due.date)) {
      deadlines.push({ task, date: deadline, time: '', deadline: true, late: false })
      continue
    }
    const date = due?.date ?? upcomingDate(task, today)
    if (date && date > today && date <= last) upcoming.push({ task, date, time: due?.time ?? '', deadline: false, late: false })
  }
  const order = (a: AgendaRow, b: AgendaRow) => a.date!.localeCompare(b.date!) ||
    (a.time || '24:00').localeCompare(b.time || '24:00') || a.task.position - b.task.position
  return { deadlines: deadlines.sort(order), upcoming: upcoming.sort(order) }
}
