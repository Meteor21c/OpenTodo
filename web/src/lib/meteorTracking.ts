// Proactive cross-day tracking on Meteor Today (OpenSpec change
// meteor-dedup-links-tracking): derives deferral counts from local activity,
// surfaces newly unblocked, waiting, deadline-risk and repeatedly deferred
// items as consolidated change-driven cards with undoable actions.
import { useLiveQuery } from 'dexie-react-hooks'
import { addDaysISO, localDueOf } from './dates'
import { db } from './db'
import { blockersOf, brokenEdges, openBlockers } from './dependencies'
import { serializeScheduleLink } from './meteorLinks'
import type { MeteorSchedulePrefs } from './meteorPrefs'
import { writeMeteorPrefs } from './meteorPrefs'
import { planNewTasks } from './ops'
import { canEditTask } from './sharing'
import type { Due, Membership, Task } from './types'
import { applyBatch } from './undo'
import { preferredPlacement } from './userPrefs'

export type TrackingKind = 'unblocked' | 'deadline_risk' | 'waiting' | 'repeated_deferral'

export interface TrackingItem {
  task: Task
  kinds: TrackingKind[]
  primary: TrackingKind
  summary: string
  detail: string
  deferCount: number
  waitingText: string
  openBlockerNames: string[]
  /** Deterministic state signature so muted items resurface when state changes. */
  sig: string
  editable: boolean
}

const SEVEN_DAYS_MS = 7 * 86_400_000
const SIXTY_DAYS_MS = 60 * 86_400_000

/**
 * Count how many times each task's due date was pushed forward in local activity rows.
 * Pure helper so unit and holdout tests can verify deterministically without IndexedDB.
 */
export function countDueDeferrals(
  rows: readonly { entity: string; entityId: string; field: string; from?: unknown; value?: unknown; ts: number }[],
  sinceTs: number,
): Map<string, number> {
  const counts = new Map<string, number>()
  for (const r of rows) {
    if (r.entity !== 'task' || r.field !== 'due' || r.ts < sinceTs) continue
    const fromDate = (r.from as Due | null | undefined)?.date
    const toDate = (r.value as Due | null | undefined)?.date
    if (typeof fromDate === 'string' && typeof toDate === 'string' && toDate > fromDate) {
      counts.set(r.entityId, (counts.get(r.entityId) ?? 0) + 1)
    }
  }
  return counts
}

const emptyDeferrals = new Map<string, number>()

export function useDueDeferralCounts(now: number): Map<string, number> {
  const bucket = Math.floor(now / 300_000) // refresh at most every 5 minutes
  return useLiveQuery(async () => {
    const since = Date.now() - SIXTY_DAYS_MS
    const rows = await db.activity.toArray()
    return countDueDeferrals(rows, since)
  }, [bucket], emptyDeferrals)
}

export interface TrackingInput {
  tasks: readonly Task[]
  allTasks: readonly Task[]
  memberships: Map<string, Membership>
  deferrals: ReadonlyMap<string, number>
  prefs: MeteorSchedulePrefs
  today: string
  now: number
  zone: string
}

const PRIORITY_ORDER: Record<TrackingKind, number> = {
  deadline_risk: 0,
  unblocked: 1,
  waiting: 2,
  repeated_deferral: 3,
}

/**
 * Consolidate all active tracking signals per task (at most one card per task).
 * Respects muted records unless the mute expired OR the task's state signature changed.
 */
export function computeTrackingItems(input: TrackingInput): TrackingItem[] {
  const { tasks, allTasks, memberships, deferrals, prefs, today, now, zone } = input
  const byId = new Map(allTasks.map(t => [t.id, t]))
  const broken = brokenEdges(allTasks)
  const leadLimit = addDaysISO(today, prefs.deadlineLeadDays)
  const out: TrackingItem[] = []

  for (const task of tasks) {
    if (task.completed_at || task.deleted_at || task.skipped) continue
    const blockers = blockersOf(task)
    const openBlks = openBlockers(task, byId, broken)
    const waitingText = (task.waiting_for ?? '').trim()
    const dueLocal = localDueOf(task.due, zone)
    const dueDate = dueLocal?.date ?? null
    const deferCount = deferrals.get(task.id) ?? 0

    const kinds: TrackingKind[] = []
    const details: string[] = []

    // 1. Newly unblocked: had blockers, none open now, and at least one finished within 7 days.
    if (blockers.length > 0 && openBlks.length === 0) {
      const recentDone = blockers
        .map(id => byId.get(id))
        .filter((b): b is Task => !!b && !!b.completed_at && now - b.completed_at <= SEVEN_DAYS_MS)
      if (recentDone.length > 0) {
        kinds.push('unblocked')
        details.push('前置「' + recentDone[0].title + '」已完成，现在可以推进')
      }
    }

    // 2. Approaching deadline risk: deadline within lead window AND (unplanned, blocked/waiting, or scheduled after deadline).
    const hasRiskDeadline = !!task.deadline && task.deadline >= today && task.deadline <= leadLimit
    const overdueDeadline = !!task.deadline && task.deadline < today
    if ((hasRiskDeadline || overdueDeadline) && (!dueDate || dueDate > task.deadline! || openBlks.length > 0 || !!waitingText)) {
      kinds.push('deadline_risk')
      if (overdueDeadline) details.push('已过截止日期 ' + task.deadline)
      else if (dueDate && dueDate > task.deadline!) details.push('安排晚于截止日 ' + task.deadline)
      else if (waitingText || openBlks.length > 0) details.push(task.deadline + ' 截止，目前仍在等待前置')
      else details.push(task.deadline + ' 截止，尚未排入日程')
    }

    // 3. Waiting on external confirmation or open blockers.
    if (waitingText || openBlks.length > 0) {
      kinds.push('waiting')
      const waitNames = [waitingText, ...openBlks.map(b => b.title)].filter(Boolean).join('、')
      details.push('正在等待：' + waitNames)
    }

    // 4. Repeated deferral threshold reached.
    if (deferCount >= prefs.deferThreshold) {
      kinds.push('repeated_deferral')
      details.push('已延期 ' + deferCount + ' 次，建议拆成更小一步或确认是否在等他人')
    }

    if (!kinds.length) continue
    kinds.sort((a, b) => PRIORITY_ORDER[a] - PRIORITY_ORDER[b])
    const primary = kinds[0]
    const sig = [
      kinds.join(','),
      task.deadline ?? '',
      dueDate ?? '',
      waitingText,
      openBlks.map(b => b.id).sort().join(','),
      String(deferCount),
    ].join('|')

    const muted = prefs.muted[task.id]
    if (muted && muted.sig === sig && today <= muted.until) continue

    const summary = primary === 'deadline_risk' ? '临近截止有阻塞' :
      primary === 'unblocked' ? '已解除等待，可推进' :
      primary === 'waiting' ? '等待外部确认' :
      '已多次延期（' + deferCount + ' 次）'

    out.push({
      task,
      kinds,
      primary,
      summary,
      detail: details.join('；'),
      deferCount,
      waitingText,
      openBlockerNames: openBlks.map(b => b.title),
      sig,
      editable: canEditTask(task, memberships),
    })
  }

  out.sort((a, b) =>
    PRIORITY_ORDER[a.primary] - PRIORITY_ORDER[b.primary] ||
    (a.task.deadline ?? '9999').localeCompare(b.task.deadline ?? '9999') ||
    b.deferCount - a.deferCount,
  )
  return out
}

export async function confirmWaitingReply(task: Task): Promise<{ label: string; undoId: string | null }> {
  const label = '已确认「' + task.title + '」收到回复'
  const entry = await applyBatch([{ entity: 'task', entityId: task.id, patch: { waiting_for: '' } }], { source: 'action', label })
  return { label, undoId: entry?.id ?? null }
}

export async function markTaskWaiting(task: Task, waitingFor: string): Promise<{ label: string; undoId: string | null }> {
  const text = waitingFor.trim().slice(0, 80)
  const label = '已标记「' + task.title + '」为等待状态'
  const entry = await applyBatch([{ entity: 'task', entityId: task.id, patch: { waiting_for: text } }], { source: 'action', label })
  return { label, undoId: entry?.id ?? null }
}

export async function createFollowUpTask(task: Task, today: string): Promise<{ label: string; undoId: string | null }> {
  const title = '跟进：' + task.title
  const { ids, changes } = await planNewTasks([{
    title,
    description: task.waiting_for ? '跟进等待条件：' + task.waiting_for : '',
    due: { date: today },
    project_id: task.project_id,
    labels: task.labels,
  }], await preferredPlacement())
  const newId = ids[0]
  for (const c of changes) {
    if (c.entity === 'task' && c.entityId === newId) {
      c.patch.schedule_link = serializeScheduleLink({ related: [task.id] }, newId)
    }
  }
  const label = '已创建跟进事项「' + title + '」'
  const entry = await applyBatch(changes.map(c => ({ ...c, create: true })), { source: 'action', label })
  return { label, undoId: entry?.id ?? null }
}

export async function snoozeTrackingAlert(prefs: MeteorSchedulePrefs, taskId: string, today: string, sig: string, days = 2): Promise<void> {
  await writeMeteorPrefs({
    ...prefs,
    muted: { ...prefs.muted, [taskId]: { until: addDaysISO(today, days), sig } },
  })
}
