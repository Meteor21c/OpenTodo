// Relative-date rules, fixed-deadline protection, waiting conditions and cycle-safe
// cascading reschedule preview (OpenSpec change meteor-dedup-links-tracking).
// All writes go through normal ops via applyBatch after live freshness checks.
import { addDaysISO, dueFromView, localDueOf } from './dates'
import { db } from './db'
import { blockersOf, brokenEdges, openBlockers } from './dependencies'
import { dayIndex } from './meteorAgenda'
import type { WeekendPolicy } from './meteorPrefs'
import type { ProposedChange } from './assistantTypes'
import { seriesDateRefusal } from './seriesDates'
import { canEditTask, scopeOf } from './sharing'
import type { Due, Membership, Task } from './types'
import { applyBatch } from './undo'

export interface ScheduleLink {
  /** Anchor task ID in the same sharing scope. */
  anchor?: string
  /** Signed day offset relative to anchor's due date (e.g. -2, +1). */
  offset?: number
  /** Count weekdays (Mon–Fri) only when applying offset. */
  workdays?: boolean
  /** What to do when a non-workdays offset lands on Saturday or Sunday. */
  weekend?: WeekendPolicy
  /** External fixed schedule/deadline lock: never shifted automatically. */
  fixed?: boolean
  /** Non-blocking related task IDs in the same sharing scope. */
  related?: string[]
}

const MAX_RELATED = 20
const MAX_OFFSET = 365

export function readScheduleLink(task?: Pick<Task, 'schedule_link'> | null): ScheduleLink {
  const raw = task?.schedule_link
  if (typeof raw !== 'string' || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw) as Partial<ScheduleLink> | null
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: ScheduleLink = {}
    if (typeof parsed.anchor === 'string' && parsed.anchor.trim()) {
      out.anchor = parsed.anchor.trim()
      if (typeof parsed.offset === 'number' && Number.isInteger(parsed.offset) && Math.abs(parsed.offset) <= MAX_OFFSET) {
        out.offset = parsed.offset
      }
      if (parsed.workdays === true) out.workdays = true
      if (parsed.weekend === 'ask' || parsed.weekend === 'prev' || parsed.weekend === 'keep') out.weekend = parsed.weekend
    }
    if (parsed.fixed === true) out.fixed = true
    if (Array.isArray(parsed.related)) {
      const unique = [...new Set(parsed.related.filter((id): id is string => typeof id === 'string' && !!id.trim()))].slice(0, MAX_RELATED)
      if (unique.length) out.related = unique
    }
    return out
  } catch {
    return {}
  }
}

export function serializeScheduleLink(link: ScheduleLink, selfId?: string): string {
  const out: ScheduleLink = {}
  if (link.anchor && link.anchor !== selfId) {
    out.anchor = link.anchor
    if (typeof link.offset === 'number' && Number.isInteger(link.offset) && Math.abs(link.offset) <= MAX_OFFSET) {
      out.offset = link.offset
    }
    if (link.workdays) out.workdays = true
    if (link.weekend && link.weekend !== 'ask') out.weekend = link.weekend
  }
  if (link.fixed) out.fixed = true
  if (link.related?.length) {
    const unique = [...new Set(link.related.filter(id => id && id !== selfId))].slice(0, MAX_RELATED)
    if (unique.length) out.related = unique
  }
  return Object.keys(out).length ? JSON.stringify(out) : ''
}

export function isWeekendISO(date: string): boolean {
  const idx = dayIndex(date)
  return idx === 5 || idx === 6
}

export function previousWorkdayISO(date: string): string {
  const idx = dayIndex(date)
  if (idx === 5) return addDaysISO(date, -1) // Saturday -> Friday
  if (idx === 6) return addDaysISO(date, -2) // Sunday -> Friday
  return date
}

export function shiftWorkdaysISO(date: string, offset: number): string {
  if (!offset) return date
  const step = offset > 0 ? 1 : -1
  let left = Math.abs(offset)
  let cur = date
  while (left > 0) {
    cur = addDaysISO(cur, step)
    if (!isWeekendISO(cur)) left--
  }
  return cur
}

export interface RelativeDateResult {
  date: string
  landedOnWeekend: boolean
  weekday: number
  prevWorkday: string
}

export function computeRelativeDate(anchorDate: string, offset: number, workdays = false): RelativeDateResult {
  const date = workdays ? shiftWorkdaysISO(anchorDate, offset) : addDaysISO(anchorDate, offset)
  const weekday = dayIndex(date)
  const landedOnWeekend = !workdays && (weekday === 5 || weekday === 6)
  return { date, landedOnWeekend, weekday, prevWorkday: previousWorkdayISO(date) }
}

/** Whether adding `taskId -> anchorId` would form a cycle in schedule_link anchors. */
export function wouldAnchorCycle(taskId: string, anchorId: string, byId: ReadonlyMap<string, Pick<Task, 'id' | 'schedule_link'>>): boolean {
  if (!anchorId || taskId === anchorId) return true
  const seen = new Set<string>([taskId])
  let cur: string | undefined = anchorId
  while (cur) {
    if (seen.has(cur)) return true
    seen.add(cur)
    cur = readScheduleLink(byId.get(cur)).anchor
  }
  return false
}

const CN_NUM = '零一二三四五六七八九'
function parseSmallCnNumber(raw: string): number {
  if (/^\d+$/.test(raw)) return Number(raw)
  const s = raw.replaceAll('两', '二').replaceAll('〇', '零')
  if (s === '十') return 10
  if (s.includes('十')) {
    const [l, r] = s.split('十')
    return (l ? parseSmallCnNumber(l) : 1) * 10 + (r ? parseSmallCnNumber(r) : 0)
  }
  const digits = [...s].map(c => CN_NUM.indexOf(c))
  if (digits.some(d => d < 0)) return NaN
  return Number(digits.join(''))
}

export interface ParsedLinkHints {
  relative?: { offsetDays: number; workdays: boolean; anchorHint: string }
  waitingFor?: string
  blockerHints: string[]
  fixedDate: boolean
}

const NUM_RE = '[0-9零〇一二两三四五六七八九十]+'
const REL_BEFORE = new RegExp(`([^，,。；;]{0,16}?)(?:提前|前)\\s*(${NUM_RE})\\s*(?:个)?(工作日|天)(?:前)?`)
const REL_PREV_DAY = /([^，,。；;]{0,16}?)(?:前一天|前一日)/
const REL_NEXT_DAY = /([^，,。；;]{0,16}?)(?:次日|后一天|第二天|翌日)/
const REL_AFTER = new RegExp(`([^，,。；;]{0,16}?)(?:后|之后)\\s*(${NUM_RE})\\s*(?:个)?(工作日|天)`)
const REL_DAYS_AFTER = new RegExp(`([^，,。；;]{0,16}?)(${NUM_RE})\\s*(?:个)?(工作日|天)(?:之)?后`)
const FIXED_RE = /(?:学院|学校|官方|外部|财务|导师|客户|公司)?[^，,。；;]{0,10}(?:固定截止|硬截止|死线|收材料|截止时间|截止日期|最晚)|截止(?:到|时间|日期)?(?:是|为)?\s*\d/
const WAIT_AFTER = /^(?:等(?:到)?\s*)?([^，,。；;]{2,24}?)(?:确认|批准|通过|盖章|签字|回复|审核|同意|完成|结束)(?:之)?后/

function cleanHint(raw: string): string {
  return raw.replace(/^(?:在|于|距离|距|离|把|给|向|对|和|与)+/, '').replace(/(?:的|之前|之后|以前|以后|前|后)+$/, '').trim()
}

/** Extract Chinese relative-date, precondition and fixed-deadline hints from one clause. */
export function extractLinkHints(raw: string): ParsedLinkHints {
  const s = raw.trim()
  const out: ParsedLinkHints = { blockerHints: [], fixedDate: FIXED_RE.test(s) }

  // Relative date phrases (exclude reminder phrases like "提前半小时提醒").
  const withoutReminder = s.replace(/提前\s*[0-9零〇一二两三四五六七八九十半个]+\s*(?:分钟|分|小时|钟头|刻钟)(?:用闹钟|用通知)?提醒[^，,。；;]*/g, '')
  let m: RegExpMatchArray | null
  if ((m = withoutReminder.match(REL_BEFORE))) {
    const n = parseSmallCnNumber(m[2])
    if (Number.isInteger(n) && n >= 1 && n <= MAX_OFFSET) {
      out.relative = { offsetDays: -n, workdays: m[3] === '工作日', anchorHint: cleanHint(m[1]) }
    }
  } else if ((m = withoutReminder.match(REL_PREV_DAY))) {
    out.relative = { offsetDays: -1, workdays: false, anchorHint: cleanHint(m[1]) }
  } else if ((m = withoutReminder.match(REL_NEXT_DAY))) {
    out.relative = { offsetDays: 1, workdays: false, anchorHint: cleanHint(m[1]) }
  } else if ((m = withoutReminder.match(REL_AFTER))) {
    const n = parseSmallCnNumber(m[2])
    if (Number.isInteger(n) && n >= 1 && n <= MAX_OFFSET) {
      out.relative = { offsetDays: n, workdays: m[3] === '工作日', anchorHint: cleanHint(m[1]) }
    }
  } else if ((m = withoutReminder.match(REL_DAYS_AFTER)) && !/^\s*\d+\s*天(?:之)?后/.test(withoutReminder)) {
    const n = parseSmallCnNumber(m[2])
    if (Number.isInteger(n) && n >= 1 && n <= MAX_OFFSET) {
      out.relative = { offsetDays: n, workdays: m[3] === '工作日', anchorHint: cleanHint(m[1]) }
    }
  }

  // Waiting / precondition phrases: supports multi-blocker lists like "导师通过、财务盖章后寄出".
  const waitLead = s.match(/^(?:等(?:到)?\s*)?([^，,。；;]{2,40}?)(?:之)?后\s*(?:再|才|就|去|开始)?/)
  if (waitLead && /(?:确认|批准|通过|盖章|签字|回复|审核|同意|完成|结束)/.test(waitLead[1])) {
    const parts = waitLead[1].split(/[、和与及]/).map(p => p.trim()).filter(Boolean)
    if (parts.length) {
      out.blockerHints = parts
      out.waitingFor = parts.join('、')
    }
  } else if ((m = s.match(WAIT_AFTER))) {
    const cond = s.slice(0, m[0].length).replace(/(?:之)?后$/, '').replace(/^等(?:到)?\s*/, '').trim()
    if (cond) {
      out.blockerHints = [cond]
      out.waitingFor = cond
    }
  } else if (/等[^，,。；;]{2,20}(?:确认|回复|批准|反馈|审核)/.test(s)) {
    const w = s.match(/等([^，,。；;]{2,20}(?:确认|回复|批准|反馈|审核))/)
    if (w) {
      out.waitingFor = w[1].trim()
      out.blockerHints = [w[1].trim()]
    }
  }
  return out
}

export type RescheduleRowKind = 'anchor' | 'move' | 'fixed' | 'waiting' | 'skipped_done' | 'skipped_readonly' | 'skipped_series'

export interface RescheduleRow {
  taskId: string
  title: string
  kind: RescheduleRowKind
  ruleLabel: string
  oldDate: string | null
  oldTime: string
  /** Effective date to write (honors shiftWeekendEarly toggle & downstream recomputation, P1-4). */
  newDate: string | null
  /** Dependency-computed raw date before any weekend-to-Friday shift (P1-4). */
  rawDate?: string | null
  newTime: string
  /** Parent task ID & relative rule metadata for live downstream cascade recomputation (P1-4). */
  parentTaskId?: string
  linkOffset?: number
  linkWorkdays?: boolean
  deadline?: string | null
  /** Stored due snapshot when preview was calculated, for stale-write protection. */
  storedDue: Due | null
  storedWaiting: string
  /** Set when a moved date lands on Saturday/Sunday without workdays flag. */
  weekendPrompt?: { date: string; weekday: number; prevWorkday: string }
  /** True when the user opts to shift the weekend date to Friday. */
  shiftWeekendEarly?: boolean
  /** Whether this movable row is included in the batch (default true for 'move'). */
  included: boolean
  /** Waiting condition text or blocker titles for 'waiting' rows. */
  waitingText?: string
  /** User can check this to clear waiting_for in the same batch. */
  clearWaiting?: boolean
  /** Warning when a new date crosses a fixed deadline or task's own deadline. */
  warning?: string
}

/** Resolve the exact date a reschedule row will apply, keeping Saturday/Sunday when shiftWeekendEarly is false (P1-4). */
export function effectiveRescheduleDate(row: RescheduleRow): string | null {
  if (row.kind === 'move' && row.weekendPrompt) {
    return row.shiftWeekendEarly ? row.weekendPrompt.prevWorkday : (row.rawDate ?? row.weekendPrompt.date)
  }
  return row.newDate
}

/** Recompute effective dates, downstream dependents, and deadline warnings after a row toggle (P1-4). */
export function recomputeReschedulePreview(
  preview: ReschedulePreview,
  patchFor?: (row: RescheduleRow) => Partial<RescheduleRow> | undefined,
): ReschedulePreview {
  const planned = new Map<string, string>()
  const nextRows: RescheduleRow[] = []
  for (const orig of preview.rows) {
    const patched: RescheduleRow = patchFor ? { ...orig, ...patchFor(orig) } : { ...orig }
    if (patched.kind === 'anchor') {
      if (patched.newDate) planned.set(patched.taskId, patched.newDate)
      nextRows.push(patched)
      continue
    }
    if (patched.kind === 'move') {
      const parentDate = patched.parentTaskId ? planned.get(patched.parentTaskId) : undefined
      if (parentDate && typeof patched.linkOffset === 'number') {
        const rel = computeRelativeDate(parentDate, patched.linkOffset, !!patched.linkWorkdays)
        patched.rawDate = rel.date
        patched.newDate = rel.date
        patched.weekendPrompt = rel.landedOnWeekend
          ? { date: rel.date, weekday: rel.weekday, prevWorkday: rel.prevWorkday }
          : undefined
        if (!rel.landedOnWeekend) patched.shiftWeekendEarly = false
      }
      const eff = effectiveRescheduleDate(patched)
      patched.newDate = eff
      patched.warning = patched.deadline && eff && eff > patched.deadline ? '改期后晚于截止日期 ' + patched.deadline : undefined
      if (patched.included && eff) planned.set(patched.taskId, eff)
      else if (patched.oldDate) planned.set(patched.taskId, patched.oldDate)
    }
    nextRows.push(patched)
  }
  return { ...preview, rows: nextRows }
}

export interface ReschedulePreview {
  anchorId: string
  anchorTitle: string
  oldDue: Due | null
  newDue: Due
  zone: string
  rows: RescheduleRow[]
}

export interface ReschedulePreviewInput {
  anchor: Task
  newDue: Due
  tasks: readonly Task[]
  memberships: Map<string, Membership>
  zone: string
  weekendDefault?: WeekendPolicy
}

export function ruleDescription(link: ScheduleLink, anchorTitle: string): string {
  if (link.fixed) return '固定截止时间 · 不跟随改期'
  if (link.anchor && typeof link.offset === 'number') {
    const abs = Math.abs(link.offset)
    const unit = link.workdays ? ' 个工作日' : ' 天'
    if (link.offset === 0) return '与「' + anchorTitle + '」同日'
    if (link.offset === 1 && !link.workdays) return '「' + anchorTitle + '」次日'
    if (link.offset === -1 && !link.workdays) return '「' + anchorTitle + '」前一天'
    return '「' + anchorTitle + '」' + (link.offset < 0 ? '前 ' : '后 ') + abs + unit
  }
  return '关联事项'
}

export function hasLinkedDependents(taskId: string, tasks: readonly Task[], memberships: Map<string, Membership>): boolean {
  const byId = new Map(tasks.map(t => [t.id, t]))
  const anchor = byId.get(taskId)
  if (!anchor || anchor.deleted_at) return false
  const anchorScope = scopeOf(anchor.project_id, memberships)
  for (const t of tasks) {
    if (t.id === taskId || t.deleted_at || scopeOf(t.project_id, memberships) !== anchorScope) continue
    const link = readScheduleLink(t)
    if (link.anchor === taskId || link.related?.includes(taskId) || blockersOf(t).includes(taskId)) return true
  }
  const anchorLink = readScheduleLink(anchor)
  if (anchorLink.related?.some(id => byId.has(id) && !byId.get(id)!.deleted_at)) return true
  return false
}

/**
 * Pure, cycle-safe cascading reschedule impact preview.
 * Separates movable relative tasks, weekend adjustments, locked fixed-deadline items,
 * waiting preconditions, and untouched completed/read-only/recurring series items.
 */
export function computeReschedulePreview(input: ReschedulePreviewInput): ReschedulePreview {
  const { anchor, newDue, tasks, memberships, zone, weekendDefault = 'ask' } = input
  const byId = new Map(tasks.map(t => [t.id, t]))
  const broken = brokenEdges(tasks)
  const anchorScope = scopeOf(anchor.project_id, memberships)
  const oldAnchorLocal = localDueOf(anchor.due, zone)
  const newAnchorLocal = localDueOf(newDue, zone)
  const newAnchorDate = newAnchorLocal?.date ?? newDue.date

  const rows: RescheduleRow[] = [{
    taskId: anchor.id,
    title: anchor.title,
    kind: 'anchor',
    ruleLabel: '本次改期对象',
    oldDate: oldAnchorLocal?.date ?? null,
    oldTime: oldAnchorLocal?.time ?? '',
    newDate: newAnchorDate,
    newTime: newAnchorLocal?.time ?? '',
    storedDue: anchor.due,
    storedWaiting: anchor.waiting_for ?? '',
    included: true,
    warning: anchor.deadline && newAnchorDate > anchor.deadline ? '新日期晚于截止日期 ' + anchor.deadline : undefined,
  }]

  // Track calculated new dates along the BFS chain so chained relative rules propagate.
  const plannedDates = new Map<string, string>([[anchor.id, newAnchorDate]])
  const visited = new Set<string>([anchor.id])
  const queue: string[] = [anchor.id]

  // 1. Traverse relative-date anchor links in BFS order (cycle-safe, same sharing scope).
  while (queue.length > 0) {
    const parentId = queue.shift()!
    const parentTask = byId.get(parentId)
    const parentNewDate = plannedDates.get(parentId)
    if (!parentNewDate) continue
    const parentTitle = parentTask?.title ?? anchor.title
    for (const t of tasks) {
      if (visited.has(t.id) || t.deleted_at) continue
      if (scopeOf(t.project_id, memberships) !== anchorScope) continue
      const link = readScheduleLink(t)
      if (link.anchor !== parentId || typeof link.offset !== 'number') continue
      visited.add(t.id)
      const oldLocal = localDueOf(t.due, zone)
      const oldDate = oldLocal?.date ?? null
      const oldTime = oldLocal?.time ?? ''
      const label = ruleDescription(link, parentTitle)

      if (t.completed_at) {
        rows.push({
          taskId: t.id, title: t.title, kind: 'skipped_done', ruleLabel: label,
          oldDate, oldTime, newDate: oldDate, newTime: oldTime,
          storedDue: t.due, storedWaiting: t.waiting_for ?? '', included: false,
        })
        continue
      }
      if (link.fixed) {
        const fixedDay = t.deadline ?? oldDate
        rows.push({
          taskId: t.id, title: t.title, kind: 'fixed', ruleLabel: '固定截止时间 · 不跟随改期',
          oldDate: fixedDay, oldTime, newDate: fixedDay, newTime: oldTime,
          storedDue: t.due, storedWaiting: t.waiting_for ?? '', included: false,
          warning: fixedDay && newAnchorDate > fixedDay ? '固定截止早于改期后的「' + anchor.title + '」' : undefined,
        })
        continue
      }
      if (!canEditTask(t, memberships)) {
        rows.push({
          taskId: t.id, title: t.title, kind: 'skipped_readonly', ruleLabel: label,
          oldDate, oldTime, newDate: oldDate, newTime: oldTime,
          storedDue: t.due, storedWaiting: t.waiting_for ?? '', included: false,
        })
        continue
      }
      if (t.recurrence && !t.series_id) {
        rows.push({
          taskId: t.id, title: t.title, kind: 'skipped_series', ruleLabel: label,
          oldDate, oldTime, newDate: oldDate, newTime: oldTime,
          storedDue: t.due, storedWaiting: t.waiting_for ?? '', included: false,
        })
        continue
      }
      const rel = computeRelativeDate(parentNewDate, link.offset, !!link.workdays)
      const policy = link.weekend ?? weekendDefault
      const shiftEarly = rel.landedOnWeekend && policy === 'prev'
      const effectiveDate = shiftEarly ? rel.prevWorkday : rel.date
      plannedDates.set(t.id, effectiveDate)
      queue.push(t.id)
      const warning = t.deadline && effectiveDate > t.deadline ? '改期后晚于截止日期 ' + t.deadline : undefined
      rows.push({
        taskId: t.id,
        title: t.title,
        kind: 'move',
        ruleLabel: label,
        oldDate,
        oldTime,
        newDate: effectiveDate,
        rawDate: rel.date,
        newTime: oldTime,
        parentTaskId: parentId,
        linkOffset: link.offset,
        linkWorkdays: !!link.workdays,
        deadline: t.deadline ?? null,
        storedDue: t.due,
        storedWaiting: t.waiting_for ?? '',
        weekendPrompt: rel.landedOnWeekend ? { date: rel.date, weekday: rel.weekday, prevWorkday: rel.prevWorkday } : undefined,
        shiftWeekendEarly: shiftEarly,
        included: true,
        warning,
      })
    }
  }

  // 2. Surface related fixed-deadline items and waiting/blocked dependents so the user sees full context.
  const anchorLink = readScheduleLink(anchor)
  const anchorRelated = new Set(anchorLink.related ?? [])
  for (const t of tasks) {
    if (visited.has(t.id) || t.deleted_at) continue
    if (scopeOf(t.project_id, memberships) !== anchorScope) continue
    const link = readScheduleLink(t)
    const isLinked = link.related?.includes(anchor.id) || anchorRelated.has(t.id) || blockersOf(t).includes(anchor.id)
    if (!isLinked) continue
    visited.add(t.id)
    const oldLocal = localDueOf(t.due, zone)
    const oldDate = oldLocal?.date ?? null
    const oldTime = oldLocal?.time ?? ''
    if (t.completed_at) {
      rows.push({
        taskId: t.id, title: t.title, kind: 'skipped_done', ruleLabel: '关联事项',
        oldDate, oldTime, newDate: oldDate, newTime: oldTime,
        storedDue: t.due, storedWaiting: t.waiting_for ?? '', included: false,
      })
      continue
    }
    const blockers = openBlockers(t, byId, broken)
    const waiting = (t.waiting_for ?? '').trim()
    if (link.fixed || (t.deadline && !blockers.length && !waiting)) {
      const fixedDay = t.deadline ?? oldDate
      rows.push({
        taskId: t.id, title: t.title, kind: 'fixed',
        ruleLabel: link.fixed ? '固定截止时间 · 不跟随改期' : '有固定截止日期 · 保持不变',
        oldDate: fixedDay, oldTime, newDate: fixedDay, newTime: oldTime,
        storedDue: t.due, storedWaiting: waiting, included: false,
        warning: fixedDay && newAnchorDate > fixedDay ? '固定截止早于改期后的「' + anchor.title + '」，请注意衔接' : undefined,
      })
    } else if (waiting || blockers.length > 0) {
      const waitDesc = [waiting, ...blockers.map(b => b.title)].filter(Boolean).join('、')
      rows.push({
        taskId: t.id, title: t.title, kind: 'waiting',
        ruleLabel: '等待前置条件 · 不自动排期',
        oldDate, oldTime, newDate: oldDate, newTime: oldTime,
        storedDue: t.due, storedWaiting: waiting, included: false,
        waitingText: waitDesc,
        clearWaiting: false,
      })
    }
  }

  return { anchorId: anchor.id, anchorTitle: anchor.title, oldDue: anchor.due, newDue, zone, rows }
}

function sameDue(a: Due | null | undefined, b: Due | null | undefined): boolean {
  return (a?.date ?? null) === (b?.date ?? null) && (a?.time ?? null) === (b?.time ?? null) && (a?.tz ?? null) === (b?.tz ?? null)
}

export interface RescheduleApplyResult {
  applied: number
  skipped: number
  label: string
  undoId: string | null
}

/**
 * Re-reads live tasks right before applying to prevent overwriting concurrent edits,
 * read-only items or invalid recurring series moves. Writes everything in ONE undoable batch.
 */
export async function applyReschedulePreview(
  preview: ReschedulePreview,
  memberships: Map<string, Membership>,
): Promise<RescheduleApplyResult> {
  const all = await db.tasks.toArray()
  const byId = new Map(all.map(t => [t.id, t]))
  const changes: ProposedChange[] = []
  let skipped = 0

  for (const row of preview.rows) {
    const live = byId.get(row.taskId)
    if (row.kind === 'anchor') {
      if (!live || live.deleted_at || live.completed_at || !canEditTask(live, memberships) || !sameDue(live.due, row.storedDue)) {
        skipped++
        continue
      }
      if (live.recurrence && !live.series_id && await seriesDateRefusal(live.id, preview.newDue)) {
        skipped++
        continue
      }
      changes.push({ entity: 'task', entityId: live.id, patch: { due: preview.newDue } })
      continue
    }
    if (row.kind === 'move' && row.included) {
      const nextDate = effectiveRescheduleDate(row)
      if (!nextDate) continue
      if (!live || live.deleted_at || live.completed_at || !canEditTask(live, memberships) || !sameDue(live.due, row.storedDue)) {
        skipped++
        continue
      }
      const nextDue = dueFromView(live.due, { date: nextDate, ...(row.oldTime ? { time: row.oldTime } : {}) }, preview.zone)
      if (live.recurrence && !live.series_id && await seriesDateRefusal(live.id, nextDue)) {
        skipped++
        continue
      }
      changes.push({ entity: 'task', entityId: live.id, patch: { due: nextDue } })
      continue
    }
    if (row.kind === 'waiting' && row.clearWaiting) {
      if (!live || live.deleted_at || live.completed_at || !canEditTask(live, memberships)) {
        skipped++
        continue
      }
      if ((live.waiting_for ?? '') !== row.storedWaiting) {
        skipped++
        continue
      }
      if (live.waiting_for) {
        changes.push({ entity: 'task', entityId: live.id, patch: { waiting_for: '' } })
      }
    }
  }

  if (!changes.length) {
    return { applied: 0, skipped, label: '没有需要更新的事项', undoId: null }
  }
  const label = changes.length === 1 ? '已调整「' + preview.anchorTitle + '」的日期' : '已联动调整 ' + changes.length + ' 项安排'
  const entry = await applyBatch(changes, { source: 'bulk', label })
  return { applied: changes.length, skipped, label, undoId: entry?.id ?? null }
}
