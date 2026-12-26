// Local, reversible scheduling. No model, storage or network dependency. A time
// proposal is only a suggestion until the owner sends it through normal review.
import { addDaysISO, dueToInstant, instantToLocalDue, localDueOf } from './dates'
import { matchingRules, memoryLabel, type ScheduleMemory } from './meteorMemoryRules'
import { shownLocation } from './locations'
import { canEditTask } from './sharing'
import { draftIntervals, existingIntervals, visibleForPlanning } from './meteorIntervals'
import { readScheduleLink } from './meteorLinks'
import { occurrencesInRange } from './occurrences'
import type { Task, Place, Membership } from './types'
import type { CaptureTask, CaptureCandidate } from '../meteor/parse'

const MIN = 60_000
const DEFAULT_MINUTES = 30
const MAX_SUMMARIES = 12

export function planningRange(day: string, text: string) {
  const count = text.match(/(?:未来|接下来|近|这)\s*(\d{1,3}|[一二两三四五六七八九十])\s*天/)
  const days = count ? Math.min(7, Math.max(1, Number(count[1]) || '一二三四五六七八九十'.indexOf(count[1].replace('两', '二')) + 1))
    : /近期|近日|最近几天|这几天|接下来几天|(?:本|这|下)(?:个)?(?:周|星期|礼拜)(?![一二三四五六日天末1-7])|一周|七天|7天|this week|next week/i.test(text) ? 7 : 1
  return { from: day, to: addDaysISO(day, days - 1) }
}

/** Return a bounded, already-scope-filtered set. Project to the actual day in
 * the viewer zone, keeping the series identifier for the local ref map. */
export function selectPlanningTasks(existing: readonly Task[], day: string, zone: string, text: string): Task[] {
  return localPlanningTasks(existing, day, zone, text).slice(0, MAX_SUMMARIES)
}

function localPlanningTasks(existing: readonly Task[], day: string, zone: string, text: string): Task[] {
  const { from, to } = planningRange(day, text)
  const start = dueToInstant({ date: from }, zone)
  const rows = new Map<string, Task>()
  for (const slot of existingIntervals(existing, addDaysISO(from, -7), to, zone).sort((a, b) => a.start - b.start)) {
    if (!slot.task || rows.has(slot.task.id) || (slot.end ?? slot.start + 1) <= start) continue
    rows.set(slot.task.id, { ...slot.task, due: { ...instantToLocalDue(slot.start, zone), tz: zone } })
  }
  for (const task of existing) {
    if (rows.has(task.id) || !visibleForPlanning(task) || task.start === 'someday') continue
    const due = localDueOf(task.due, zone)
    // A deadline in scope can be relevant by itself, even if its work session
    // is outside the range. Do not leak the unrelated session date.
    const deadline = task.deadline && task.deadline >= from && task.deadline <= to
    if (due?.time) {
      if (deadline) rows.set(task.id, { ...task, due: null })
      continue
    }
    let date = due?.date
    if (date && date < from && task.recurrence && !task.series_id) {
      date = occurrencesInRange(task, existing, from, from, to, zone).projections.find(p => !p.afterCompletion)?.date
    }
    const inRange = date && date >= from && date <= to
    const backlog = !task.due && !task.deadline && (!task.start || task.start <= to) && /待办|优先级|未安排|未排期|积压|backlog/i.test(text)
    if (inRange || deadline || backlog || (!task.due && task.start && task.start >= from && task.start <= to)) {
      rows.set(task.id, { ...task, due: inRange && date ? { date } : null })
    }
  }
  return [...rows.values()].sort((a, b) => {
    const rank = (t: Task) => t.deadline && t.deadline <= to ? 0 : t.due?.time ? 1 : 2
    return rank(a) - rank(b) || a.priority - b.priority || (a.due?.date ?? 'z').localeCompare(b.due?.date ?? 'z') ||
      (a.due?.time ?? '').localeCompare(b.due?.time ?? '') || a.id.localeCompare(b.id)
  })
}

/** Construct an opaque-ref projection, without notes, member IDs or coordinates. */
export function planningCandidates(
  existing: readonly Task[], day: string, zone: string, text: string, memberships: ReadonlyMap<string, Membership>,
  places: ReadonlyMap<string, Place> = new Map(),
): { candidates: CaptureCandidate[]; refToTaskId: Map<string, string> } {
  const selected = selectPlanningTasks(existing, day, zone, text)
  const roles = new Map(memberships)
  const refs = new Map(selected.map((t, i) => [t.id, `c${i + 1}`]))
  const candidates = selected.map(t => {
    const loc = shownLocation(t, places)
    const location = loc && !loc.encrypted ? (loc.name || loc.address).trim().slice(0, 100) : ''
    const blockedByRefs = (t.blocked_by ?? []).flatMap(id => refs.has(id) ? [refs.get(id)!] : [])
    return {
      ref: refs.get(t.id)!, title: t.title.trim().slice(0, 160), priority: t.priority,
      ...(t.due ? { due: t.due.date + (t.due.time ? `T${t.due.time}` : '') } : {}),
      ...(t.deadline ? { deadline: t.deadline } : {}),
      ...(t.estimate_minutes ? { durationMinutes: t.estimate_minutes } : {}),
      ...(blockedByRefs.length ? { blockedByRefs } : {}),
      ...(location ? { location } : {}),
      ...(t.recurrence ? { recurring: true } : {}),
      ...(readScheduleLink(t).fixed ? { fixedDate: true } : {}),
      ...(!canEditTask(t, roles) || t.recurrence || t.series_id || readScheduleLink(t).fixed ? { readOnly: true } : {}),
    }
  })
  return { candidates, refToTaskId: new Map([...refs].map(([id, ref]) => [ref, id])) }
}

interface Span { start: number; end: number }
interface Work {
  id: string
  title: string
  index?: number
  task?: Task
  date?: string
  deadline?: string
  earliest?: number
  minutes: number
  assumed: boolean
  durationRule?: number
  reminderRule?: number
  priority: number
  blocked: string[]
  waiting: boolean
  evening: boolean
}

interface PlanningInput {
  rules?: readonly ScheduleMemory[]
  isShared?: (task: Task) => boolean
  drafts: readonly CaptureTask[]
  existing: readonly Task[]
  day: string
  zone: string
  text: string
  targetIds?: readonly (string | undefined)[]
  canEditExisting?: (task: Task) => boolean
  refToTaskId?: ReadonlyMap<string, string>
  now?: number
}

function gaps(windows: Span[], busy: Span[]): Span[] {
  const sorted = [...busy].sort((a, b) => a.start - b.start)
  return windows.flatMap(w => {
    let cursor = w.start
    const free: Span[] = []
    for (const slot of sorted) {
      if (slot.end <= cursor) continue
      if (slot.start >= w.end) break
      if (slot.start > cursor) free.push({ start: cursor, end: slot.start })
      cursor = Math.max(cursor, slot.end)
      if (cursor >= w.end) break
    }
    if (cursor < w.end) free.push({ start: cursor, end: w.end })
    return free
  })
}

function reserve(free: Span[], length: number, split: boolean, relaxed: boolean): Span[] {
  // Preserve time for a break in the alternative when that still fits.
  const ordered = relaxed ? [...free].sort((a, b) => b.end - b.start - (a.end - a.start)) : free
  const roomy = relaxed && ordered.find(v => v.end - v.start >= length + 30 * MIN)
  const whole = roomy || ordered.find(v => v.end - v.start >= length)
  if (whole) {
    const start = whole.start + (roomy ? 30 * MIN : 0)
    return [{ start, end: start + length }]
  }
  if (!split) return []
  let left = length
  const blocks: Span[] = []
  for (const slot of free) {
    const available = slot.end - slot.start
    if (available < Math.min(left, 15 * MIN)) continue
    const used = Math.min(left, available)
    blocks.push({ start: slot.start, end: slot.start + used })
    left -= used
    if (!left) return blocks
  }
  return []
}

/** Conservative, deterministic first-fit scheduling with a second plan that
 * favors large gaps. Never drop constraints in order to fill the day. */
export function planLocalDay(input: PlanningInput, relaxed = false) {
  const { drafts, existing, day, zone, text, targetIds = [], refToTaskId, canEditExisting } = input
  const { from, to } = planningRange(day, text)
  const at = (date: string, time: string) => dueToInstant({ date, time }, zone)
  const now = input.now ?? Date.now()
  const begin = Math.max(at(from, '00:00'), now)
  const end = at(addDaysISO(to, 1), '00:00')
  const split = /(?:可以|允许|能|可|请|帮我)拆分|分成几段|分段安排|分开做/.test(text) && !/不.{0,3}(?:拆分|分段|分开做)/.test(text)
  const prefs = /(?:优先|尽量|安排在|只在|偏好)(?:在)?(早上|上午|下午|晚上|傍晚)/.exec(text)?.[1]
  const hours = prefs === '上午' || prefs === '早上' ? ['08:00', '12:00'] : prefs === '下午' ? ['13:00', '18:00'] : prefs ? ['18:00', '21:00'] : ['09:00', '21:00']
  const windows: Span[] = []
  const pauses: Span[] = []
  const rules = input.rules ?? []
  const used = new Set<string>()
  const remember = (rule: ScheduleMemory) => used.add(memoryLabel(rule))
  for (let date = from; date <= to; date = addDaysISO(date, 1)) {
    const daily = matchingRules(rules, date, '', text)
    const workHours = !prefs && daily.find(r => r.kind === 'hours')
    if (workHours) {
      remember(workHours)
      if (from === to) hours.splice(0, 2, workHours.start!, workHours.end!)
    }
    for (const pause of daily.filter(r => r.kind === 'break')) {
      pauses.push({ start: at(date, pause.start!), end: at(date, pause.end!) })
      remember(pause)
    }
    const start = Math.max(at(date, workHours ? workHours.start! : hours[0]), Math.ceil(begin / (5 * MIN)) * 5 * MIN)
    const endTime = at(date, workHours ? workHours.end! : hours[1])
    if (start < endTime) windows.push({ start, end: endTime })
  }
  const draftSlots = draftIntervals(drafts, zone)
  const replaced = new Set(draftSlots.flatMap(slot => {
    const id = slot.index === undefined ? undefined : targetIds[slot.index]
    return id ? [id] : []
  }))
  const editing = new Set(targetIds.filter((id, i) => id && drafts[i] && !drafts[i].needsAnswer))
  const timed = [
    ...existingIntervals(existing, addDaysISO(from, -7), to, zone).filter(s => !s.task || !replaced.has(s.task.id)),
    ...draftSlots,
  ].filter(s => s.start < end && (s.end ?? s.start + DEFAULT_MINUTES * MIN) > begin)
  const busy = timed.map(s => ({ start: s.start, end: s.end ?? s.start + DEFAULT_MINUTES * MIN }))
  busy.push(...pauses)
  const finished = new Map<string, number>()
  for (const t of existing) if (t.completed_at || t.deleted_at || t.skipped) finished.set(t.id, 0)
  for (const row of timed) {
    const id = row.task?.id ?? `batch:${row.index}`
    // Unknown ends and repeating series cannot prove a prerequisite finished.
    if (row.end && !row.task?.recurrence && !(row.index !== undefined && drafts[row.index].recurrence)) {
      finished.set(id, row.end)
      const replacedId = row.index !== undefined && targetIds[row.index]
      if (replacedId) finished.set(replacedId, row.end)
    }
  }
  const work: Work[] = []
  const held: { title: string; reason: string; missing?: number }[] = []
  const selected = localPlanningTasks(existing, day, zone, text)
  const original = new Map(existing.map(t => [t.id, t]))
  for (const row of selected) {
    const t = original.get(row.id)!
    if (t.due?.time || editing.has(t.id) || t.start === 'someday' || t.recurrence || t.series_id || readScheduleLink(t).fixed) continue
    if (canEditExisting && !canEditExisting(t)) continue
    if (t.due && !row.due) continue
    work.push({
      id: t.id, task: t, title: t.title, date: row.due?.date, deadline: t.deadline || undefined,
      earliest: t.start ? at(t.start, t.start_time || '00:00') : undefined,
      minutes: t.estimate_minutes || DEFAULT_MINUTES, assumed: !t.estimate_minutes, priority: t.priority,
      blocked: t.blocked_by ?? [], waiting: !!t.waiting_for?.trim(), evening: !!t.evening,
    })
  }
  drafts.forEach((d, index) => {
    const originalTask = original.get(targetIds[index] ?? '')
    if (d.needsAnswer || d.due.includes('T') || d.fixedDate || d.recurrence || d.relative || originalTask?.due?.time || readScheduleLink(originalTask).fixed ||
        originalTask?.recurrence || originalTask?.series_id || originalTask?.start === 'someday' || (originalTask && canEditExisting && !canEditExisting(originalTask))) return
    if (d.due && (d.due < from || d.due > to)) return
    const estimate = d.durationMinutes || originalTask?.estimate_minutes
    work.push({
      id: `batch:${index}`, title: d.title, index, date: d.due || undefined, deadline: d.deadline || originalTask?.deadline || undefined,
      earliest: originalTask?.start ? at(originalTask.start, originalTask.start_time || '00:00') : undefined,
      minutes: estimate || DEFAULT_MINUTES, assumed: !estimate, priority: d.urgent ? 1 : originalTask?.priority ?? 4,
      blocked: [...(d.blockedByRefs ?? []).map(ref => refToTaskId?.get(ref) ?? ref), ...(originalTask?.blocked_by ?? [])],
      waiting: !!d.waitingFor?.trim() || !!originalTask?.waiting_for?.trim(), evening: !!originalTask?.evening,
    })
  })
  const impacts = new Set(work.flatMap(w => w.blocked))
  work.sort((a, b) => (a.deadline ?? 'z').localeCompare(b.deadline ?? 'z') || Number(impacts.has(b.id)) - Number(impacts.has(a.id)) ||
    a.priority - b.priority || b.minutes - a.minutes)
  const scheduled: { item: Work; blocks: Span[]; reason: string }[] = []
  const pending = [...work]
  while (pending.length) {
    const i = pending.findIndex(w => w.waiting || w.blocked.every(id => finished.has(id)))
    if (i < 0) {
      for (const row of pending) held.push({ title: row.title, reason: '先确认前置事项已完成' })
      break
    }
    const [item] = pending.splice(i, 1)
    const { date, deadline, title } = item
    let minutes = item.minutes
    if (item.waiting) { held.push({ title, reason: '等待条件尚未满足' }); continue }
    if (deadline && (date ?? from) > deadline) { held.push({ title, reason: '已超过截止日期，请先调整期限' }); continue }
    const earliest = Math.max(begin, item.earliest ?? 0, ...item.blocked.map(id => finished.get(id)!))
    const free = gaps(windows, busy).flatMap(v => {
      const on = instantToLocalDue(v.start, zone).date
      if ((date && on !== date) || (deadline && on > deadline)) return []
      const start = Math.max(v.start, earliest, item.evening ? at(on, '18:00') : 0)
      return v.end > start ? [{ start, end: v.end }] : []
    })
    // Fit each candidate on its own date. A Monday default must never be
    // carried over when the first available slot turns out to be Tuesday.
    let blocks: Span[] = []
    const draft = item.index == null ? undefined : drafts[item.index]
    const personal = rules.some(r => r.kind === 'duration' || r.kind === 'reminder' || r.kind === 'prefer') &&
      !draft?.shared && !(item.task && input.isShared?.(item.task))
    if (personal) {
      const choices = free.map(gap => {
        const on = instantToLocalDue(gap.start, zone).date
        const matches = matchingRules(rules, on, title, text)
        const duration = item.assumed && matches.find(r => r.kind === 'duration')
        const reminder = draft && !targetIds[item.index!] && draft.reminderMinutes == null && !draft.reminderAt && matches.find(r => r.kind === 'reminder')
        const prefer = !prefs && matches.find(r => r.kind === 'prefer')
        const length = duration ? duration.minutes! : minutes
        const range = prefer && (prefer.period === 'morning' ? ['00:00', '12:00'] : prefer.period === 'afternoon' ? ['12:00', '18:00'] : ['18:00', '23:59'])
        const start = range ? Math.max(gap.start, at(on, range[0])) : gap.start
        const end = range ? Math.min(gap.end, at(on, range[1])) : gap.end
        const preferred = !!range && start + length * MIN <= end
        return { ...(preferred ? { start, end } : gap), length, duration, reminder, prefer: preferred && prefer }
      }).filter(c => c.start + c.length * MIN <= c.end)
      const pick = choices.sort((a, b) => Number(!!b.prefer) - Number(!!a.prefer) ||
        (relaxed ? b.end - b.start - (a.end - a.start) : a.start - b.start))[0]
      if (pick) {
        blocks = reserve([pick], pick.length * MIN, false, relaxed)
        if (pick.duration) {
          item.durationRule = item.minutes = pick.length
          item.assumed = false
          remember(pick.duration)
        }
        if (pick.reminder) { item.reminderRule = pick.reminder.minutes; remember(pick.reminder) }
        if (pick.prefer) remember(pick.prefer)
      }
    }
    if (!blocks.length) {
      const common = item.assumed && personal && matchingRules(rules, date || from, title, text).find(r => r.kind === 'duration')
      if (common && (date || from === to)) {
        item.durationRule = item.minutes = minutes = common.minutes!
        item.assumed = false
        remember(common)
      }
      if (!personal || split) {
        // Don't split a multi-day task across incompatible duration defaults.
        const compatible = !item.assumed || !personal || !free.some(v =>
          matchingRules(rules, instantToLocalDue(v.start, zone).date, title, text).some(r => r.kind === 'duration'))
        if (compatible) blocks = reserve(free, minutes * MIN, split, relaxed)
      }
    }
    if (!blocks.length) {
      const capacity = split ? free.reduce((sum, v) => sum + (v.end - v.start >= 15 * MIN ? v.end - v.start : 0), 0) : Math.max(0, ...free.map(v => v.end - v.start))
      const missing = Math.max(0, Math.ceil(minutes - capacity / MIN))
      const reason = deadline ? '建议调整其他事项或期限' : '建议推迟这项'
      held.push({ title, reason: `${split ? '空档' : '连续空档'}还差 ${missing} 分钟，${reason}`, missing })
      continue
    }
    const reason = [deadline && `${deadline.slice(5)} 截止`, impacts.has(item.id) && '后续事项依赖', item.blocked.length && '前置事项完成后', item.priority < 4 && `P${item.priority}`, item.evening && '晚上'].filter(Boolean).join(' · ')
    scheduled.push({ item, blocks, reason: reason || (relaxed ? '优先宽裕时段' : '优先最早空档') })
    busy.push(...blocks)
    finished.set(item.id, blocks.at(-1)!.end)
    const replacedId = item.index !== undefined && targetIds[item.index]
    if (replacedId) finished.set(replacedId, blocks.at(-1)!.end)
  }
  const remaining = gaps(windows, busy)
  return {
    from, to, hours, used: [...used], scheduled: scheduled.sort((a, b) => a.blocks[0].start - b.blocks[0].start), held,
    assumed: work.some(w => w.assumed) || timed.some(t => !t.end), locked: timed.length,
    gap: relaxed ? [...remaining].sort((a, b) => b.end - b.start - (a.end - a.start))[0] : remaining[0],
  }
}
