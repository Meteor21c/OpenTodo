// Calendar tasks store a duration estimate, not a confirmed end. Keep the
// distinction through projection, matching and the final review.
import type { CaptureTask } from '../meteor/parse'
import { PREFIX } from './crypto'
import { addDaysISO, dueToInstant, instantToLocalDue, localDueOf } from './dates'
import { captureDue } from './meteorCapture'
import { rangeProjectionCap, rewriteRecurrenceInterval } from './meteorRecurrence'
import { occurrencesInRange, walkOccurrences } from './occurrences'
import { parseRule } from './recurrence'
import { isOccurrenceRecord, recordDate } from './recurring'
import type { Due, Task } from './types'

const MINUTE = 60_000
const NEAR = 30 * MINUTE
const MAX_DURATION = 7 * 24 * 60
export type ConflictKind = 'overlap' | 'estimate' | 'near'

export interface PlanInterval {
  start: number
  end?: number
  task?: Task
  index?: number
  title: string
  due: string
}

export interface TimeConflict {
  first: PlanInterval
  second: PlanInterval
  kind: ConflictKind
  count: number
}

export function visibleForPlanning(t: Task): boolean {
  return !t.deleted_at && !t.completed_at && !t.skipped && !!t.title?.trim() && !t.title.startsWith(PREFIX)
}

function interval(due: Due, zone: string, minutes: number | null | undefined, title: string): PlanInterval {
  const start = dueToInstant(due, zone)
  const local = instantToLocalDue(start, zone)
  const end = minutes && Number.isInteger(minutes) && minutes > 0 && minutes <= MAX_DURATION ? start + minutes * MINUTE : undefined
  return { start, end, due: `${local.date}T${local.time}`, title }
}

// Projection must receive exception records too, including completed, moved and
// skipped occurrences. A moved occurrence also occupies its new time as a row.
export function existingIntervals(tasks: readonly Task[], from: string, to: string, zone: string): PlanInterval[] {
  const out: PlanInterval[] = []
  const exceptions = new Set<string>()
  for (const record of tasks) {
    if (!record.deleted_at && isOccurrenceRecord(record)) exceptions.add(`${record.series_id}/${recordDate(record)}`)
  }
  for (const task of tasks) {
    if (!visibleForPlanning(task) || !task.due?.time) continue
    const due = task.due
    const baseDate = localDueOf(due, zone).date
    if (baseDate > to) continue
    if (baseDate >= from && !exceptions.has(`${task.id}/${due.date}`)) {
      out.push({ ...interval(due, zone, task.estimate_minutes, task.title), task })
    }
    if (!task.recurrence || task.series_id || baseDate === to) continue
    const { projections } = occurrencesInRange(task, tasks, from, from, to, zone, rangeProjectionCap(from, to))
    for (const p of projections) {
      if (p.afterCompletion || p.date > to) continue
      out.push({ ...interval({ ...due, date: p.occurrence }, zone, task.estimate_minutes, task.title), task })
    }
  }
  return out
}

export function draftIntervals(drafts: readonly CaptureTask[], zone: string): PlanInterval[] {
  const out: PlanInterval[] = []
  drafts.forEach((draft, index) => {
    if (draft.needsAnswer) return
    const due = captureDue(draft.due, draft.zone || zone)
    if (!due?.time) return
    const add = (date: string) => out.push({ ...interval({ ...due, date }, zone, draft.durationMinutes, draft.title), index })
    add(due.date)
    if (!draft.recurrence) return
    // The chosen start week has already aligned the first due. Keep that phase.
    const rule = draft.weekParity === 'odd' || draft.weekParity === 'even'
      ? rewriteRecurrenceInterval(draft.recurrence, 2, due.date) : draft.recurrence
    const parsed = parseRule(rule || '')
    if (!parsed.ok || parsed.rule.afterCompletion) return
    const end = addDaysISO(due.date, 55)
    const more = walkOccurrences(parsed.rule, due.date, due.date, 0, due.date, end, undefined, undefined, 56)
    more.dates.forEach(add)
  })
  return out
}

function overlap(first: PlanInterval, second: PlanInterval): ConflictKind | undefined {
  if (!first.end || !second.end) {
    // An unknown end is a point, never an invented occupied interval. If the
    // earlier event has a known end we can still rule out a touching boundary.
    return (first.end ? second.start < first.end : second.start - first.start < NEAR) ? 'near' : undefined
  }
  if (first.start >= second.end || second.start >= first.end) return undefined
  return first.task || second.task ? 'estimate' : 'overlap'
}

function pairId(a: PlanInterval, b: PlanInterval): string {
  const id = (v: PlanInterval) => v.task ? `t:${v.task.id}` : `d:${v.index}`
  return [id(a), id(b)].sort().join('/')
}

/** Compare only active intervals. Repeated occurrences are folded by pair. */
function sweep(slots: PlanInterval[], compareExisting: boolean, drafts: readonly CaptureTask[], targets: readonly (string | undefined)[]) {
  const pairs = new Map<string, TimeConflict>()
  let active: PlanInterval[] = []
  for (const second of slots.sort((a, b) => a.start - b.start)) {
    active = active.filter(a => (a.end ?? a.start + NEAR) > second.start)
    for (const first of active) {
      if (first.task && second.task && (!compareExisting || first.task.id === second.task.id)) continue
      if (first.index !== undefined && second.index !== undefined) {
        if (first.index === second.index) continue
        const a = drafts[first.index].weekParity, b = drafts[second.index].weekParity
        if ((a === 'odd' && b === 'even') || (a === 'even' && b === 'odd')) continue
      }
      const other = first.task ?? second.task
      const i = first.index ?? second.index
      if (other && i !== undefined && targets[i] === other.id) continue
      const kind = overlap(first, second)
      if (!kind) continue
      const id = pairId(first, second)
      const prev = pairs.get(id)
      if (prev) prev.count++
      else pairs.set(id, { first, second, kind, count: 1 })
    }
    active.push(second)
  }
  return [...pairs.values()]
}

export function reviewTimeConflicts(
  drafts: readonly CaptureTask[], tasks: readonly Task[], zone: string,
  range?: { from: string; to: string }, targets: readonly (string | undefined)[] = [],
) {
  const added = draftIntervals(drafts, zone)
  const intervals: PlanInterval[] = []
  // Merge adjacent date windows. Two unrelated drafts years apart should not
  // force projection (or truncation) of every intervening day.
  const windows: { from: string; to: string }[] = []
  const events: { start: number; end: number }[] = []
  for (const row of [...added].sort((a, b) => a.start - b.start)) {
    const from = addDaysISO(row.due.slice(0, 10), -7)
    const end = row.end ?? row.start + NEAR
    const to = instantToLocalDue(end - 1, zone).date
    const event = events.at(-1)
    if (event && row.start <= event.end) event.end = Math.max(event.end, end)
    else events.push({ start: row.start, end })
    const last = windows.at(-1)
    if (last && last.to >= from) last.to = last.to > to ? last.to : to
    else windows.push({ from, to })
  }
  if (!windows.length && !drafts.length && range) windows.push({ from: addDaysISO(range.from, -7), to: range.to })
  for (const { from, to } of windows) intervals.push(...existingIntervals(tasks, from, to, zone))
  const start = range && dueToInstant({ date: range.from }, zone)
  const moved = new Set(added.flatMap(s => s.index === undefined ? [] : [targets[s.index]]))
  let index = 0
  const relevant = intervals.sort((a, b) => a.start - b.start).filter(row => {
    const end = row.end ?? row.start + NEAR
    if (!added.length) return start !== undefined && end > start
    if (row.task && !row.task.recurrence && moved.has(row.task.id)) return false
    while (index < events.length && events[index].end <= row.start) index++
    return index < events.length && end > events[index].start
  })
  const pairs = sweep([...added, ...relevant], !drafts.length, drafts, targets)
  return { pairs, checked: relevant.length + added.length }
}
