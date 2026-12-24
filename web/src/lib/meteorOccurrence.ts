// A scoped correction changes dates only. A model's text never supplies the
// original occurrence, the effective range, or the identity to write.
import type { CaptureTask } from '../meteor/parse'
import { addDaysISO, daysBetweenISO, dueFromView, dueToInstant, instantToLocalDue, localDueOf } from './dates'
import { db } from './db'
import { nameId } from './ids'
import { lineageRows } from './lineageRows'
import { captureDue, TargetChanged } from './meteorCapture'
import { readScheduleLink } from './meteorLinks'
import { formatRecurrenceChinese } from './meteorRecurrence'
import { occurrencesInRange } from './occurrences'
import { getDeviceId, mutationTables, type Change } from './ops'
import { canonicalOf } from './recurrence'
import { currentOccurrence, exceptionOn, seriesBudget, seriesRule } from './recurring'
import { isReusable } from './reusable'
import { isActionable, planActOn, planCarry } from './seriesPlan'
import { planSplit } from './seriesSplit'
import { propose } from './seriesSplitActions'
import { canEditTask, currentUserId, membershipMap } from './sharing'
import type { Due, Reminder, Task } from './types'
import { applyBatch } from './undo'
import { readWorkspaceState, tasksIn } from './workspaces'

export type OccurrenceScope = 'once' | 'following'
interface Context {
  series: Task
  rows: Task[]
  reminders: Reminder[]
  identity: string
  today: string
}

const weekdayBit = (day: string) => 1 << (new Date(day + 'T12:00:00Z').getUTCDay() || 7)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const stableTarget = (t: Task) => [t.id, t.project_id, t.title, t.due, t.recurrence, t._clock]

/** Use the actual stored series and its exceptions. Scope, membership, lineage
 * and reminders are all read again inside the transaction before applying. */
export async function readOccurrenceReview(existing: Task, zone: string): Promise<Context> {
  const [series, state, projects, me, members, rows, reminders] = await Promise.all([
    db.tasks.get(existing.id), readWorkspaceState(), db.projects.toArray(), currentUserId(), membershipMap(),
    lineageRows(existing.id), db.reminders.where('task_id').equals(existing.id).toArray(),
  ])
  const project = projects.find(p => p.id === series?.project_id)
  const rule = seriesRule(series)
  if (!series || !series.due || !rule || rule.afterCompletion || series.series_id || series.skipped || series.habit || series.span ||
    readScheduleLink(series).fixed || (series._e2ee?.raw && Object.keys(series._e2ee.raw).length) ||
    !same(stableTarget(existing), stableTarget(series)) || !tasksIn(state, projects, [series]).length || !canEditTask(series, members) ||
    (series.project_id && (members.has(series.project_id) || !project || project.archived || project.deleted_at || isReusable(project)))) throw new TargetChanged()
  const today = instantToLocalDue(Date.now(), series.due.tz || zone).date
  const identity = JSON.stringify([db.name, me, state.current, !!state.all, today, rows, reminders])
  return { series, rows, reminders: reminders.filter(r => !r.deleted_at), identity, today }
}

export function suggestOriginal(ctx: Context, draft: CaptureTask, zone: string) {
  const { series, rows, today } = ctx
  const current = currentOccurrence(series, seriesRule(series)!, rows, today)
  const target = captureDue(draft.due, draft.zone || zone)
  if (!current || !target) return ''
  const date = localDueOf(target, series.due?.tz || zone).date
  const from = addDaysISO(date, -7), to = addDaysISO(date, 7)
  const occurrences = occurrencesInRange(series, rows, today, from, to, series.due?.tz || zone, 16).projections
  const dates = new Set([current, ...occurrences.map(p => p.occurrence)])
  return [...dates].filter(d => d >= from && d <= to).sort((a, b) => Math.abs(daysBetweenISO(a, date)) - Math.abs(daysBetweenISO(b, date)))[0] ?? current
}

// Keep the recurrence's original end or count. A weekday change is safe to
// infer only for a weekly pattern that originally had exactly one weekday.
function followingRule(series: Task, date: string, to: string) {
  const rule = seriesRule(series)!
  if (date === to) return canonicalOf(rule)
  const single = rule.kind === 'weekdays' && rule.days === weekdayBit(date)
  if (!single && !(rule.kind === 'interval' && rule.unit === 'week')) return null
  if (to < date || daysBetweenISO(date, to) >= 7 || (rule.until && to > rule.until)) return null
  return canonicalOf({ ...rule, kind: 'weekdays', days: weekdayBit(to), interval: rule.interval, afterCompletion: false })
}

function preserveReminderOptions(changes: Change[], reminders: Reminder[], id: string) {
  for (const change of changes) {
    if (change.entity !== 'reminder') continue
    const row = reminders.find(r => nameId('occurrence-reminder', `${id}:${r.id}`) === change.entityId)
    if (row?.urgent) change.patch.urgent = true
    if (row?.only_device) change.patch.only_device = row.only_device
    if (row?.repeat_minutes) change.patch.repeat_minutes = row.repeat_minutes
  }
}

function display(due: Due, zone: string, minutes?: number | null) {
  const d = localDueOf(due, zone)
  if (!d.time) return `${d.date} 全天`
  const end = minutes ? instantToLocalDue(dueToInstant(due, zone) + minutes * 60_000, zone) : null
  return `${d.date} ${d.time}${end ? `–${end.date === d.date ? '' : end.date + ' '}${end.time}` : ''}`
}

export function occurrencePlan(ctx: Context, draft: CaptureTask, zone: string, date: string, scope: OccurrenceScope):
  { error: string } | { before: string; after: string; scopeLabel: string; reminders: string[]; changes: Change[]; label: string } {
  const { series, rows, reminders, today } = ctx
  const target = captureDue(draft.due, draft.zone || zone)
  const rule = seriesRule(series)
  if (!series.due || !target || draft.needsAnswer || !rule || rule.afterCompletion || draft.shared || !captureDue(date) || date.length !== 10) return { error: '请核对原日期和调整后的时间。' }
  if (!isActionable(series, rule, date, rows, today) || exceptionOn(series, date, rows)) return { error: '这天没有可调整的原始日程，请核对日期。' }
  const original = { ...series.due, date }
  const viewed = localDueOf(target, zone)
  const due = dueFromView(original, { date: viewed.date, ...(viewed.time ? { time: viewed.time } : {}) }, zone)!
  if (series.due.time && !due.time) return { error: '请先补充新的开始时间。' }
  if (due.date === date && due.time === original.time && (!draft.durationMinutes || draft.durationMinutes === series.estimate_minutes)) return { error: '调整前后的时段相同。' }
  if (due.date !== date && exceptionOn(series, due.date, rows)) return { error: '目标日期已有例外安排，请核对日期。' }
  const patch = { due, ...(draft.durationMinutes && Number.isInteger(draft.durationMinutes) && draft.durationMinutes > 0 && draft.durationMinutes <= 10080 ? { estimate_minutes: draft.durationMinutes } : {}) }
  const now = Date.now()
  let changes: Change[], id: string, scopeLabel: string
  if (scope === 'once') {
    const plan = planActOn(series, date, { kind: 'edit', patch }, rows, now, today, reminders)
    if (!plan || plan.end) return { error: '无法单独调整本次，请打开日程详情核对。' }
    id = plan.recordId
    changes = plan.changes
    scopeLabel = `仅调整 ${date} 这一次，其他日期不变。`
  } else {
    const recurrence = followingRule(series, date, due.date)
    const limit = seriesBudget(series, rows).end
    if (!recurrence || (limit && due.date > limit)) return { error: '无法确定后续重复日期，请改为仅本次或在日程详情中修改周期。' }
    const delta = { ...patch, ...(due.date === date ? {} : { recurrence }) }
    if (date === currentOccurrence(series, rule, rows, today)) {
      id = series.id
      changes = [{ entity: 'task', entityId: id, patch: delta }, ...planCarry(series, delta, rows, date)]
    } else {
      const split = planSplit(series, date, delta, rows, now, today, reminders)
      if (!split || split.first !== due.date) return { error: '后续周期无法从所选日期开始，请核对生效日期。' }
      changes = split.changes
      id = split.pieceId
    }
    scopeLabel = `从 ${date} 起 · ${formatRecurrenceChinese(recurrence)}，保留此前记录。`
  }
  preserveReminderOptions(changes, reminders, id)
  const alerts = reminders.filter(r => (r.kind ?? 'relative') === 'relative').map(r => {
    const at = (d: Due) => display(instantToLocalDue(dueToInstant(d, zone, '09:00') + (r.offset_minutes ?? 0) * 60_000, zone), zone)
    return `${at(original)} → ${at(due)}${r.urgent ? ' · 强提醒' : ''}`
  })
  if (!alerts.length) alerts.push('原日程没有相对提醒')
  if (reminders.some(r => r.kind && r.kind !== 'relative')) alerts.push('其他提醒保留在原周期，不随本次移动')
  return {
    before: display(original, zone, series.estimate_minutes), after: display(due, zone, patch.estimate_minutes ?? series.estimate_minutes),
    scopeLabel, reminders: alerts, changes, label: scope === 'once' ? '已调整本次日程' : '已调整本次及后续日程',
  }
}

export async function confirmOccurrence(ctx: Context, draft: CaptureTask, zone: string, date: string, scope: OccurrenceScope) {
  await getDeviceId()
  return db.transaction('rw', [...mutationTables(), db.memberships, db.workspaces, db.assistantUndo], async () => {
    const fresh = await readOccurrenceReview(ctx.series, zone)
    if (fresh.identity !== ctx.identity) throw new TargetChanged()
    const plan = occurrencePlan(fresh, draft, zone, date, scope)
    if ('error' in plan) throw new TargetChanged()
    const proposed = await propose(plan.changes)
    const entry = await applyBatch(proposed, { source: 'action', label: plan.label, remindersReviewed: true })
    if (!entry) throw new TargetChanged()
    return { label: plan.label, undoId: entry.id }
  })
}
