// Buffered draft model & atomic commit helper for MeteorTaskDetail (R29):
// keeps every user edit inside Task Detail local in memory until the user
// explicitly clicks the top-right "保存" button (or presses Cmd/Ctrl+S).
import { dueToInstant, localDueOf, logicalToday } from '../../lib/dates'
import { locationOf } from '../../lib/locations'
import type { MeteorSchedulePrefs } from '../../lib/meteorPrefs'
import {
  createUrgentPush,
  defaultCaptureReminderAt,
  formatAbsoluteReminderAt,
  parseAbsoluteReminderAt,
  readUrgentPush,
  type ReminderScope,
} from '../../lib/meteorReminders'
import {
  moveTaskToWaitlist,
  resolveWaitGroupId,
  scheduleWaitlistTask,
  setTaskWaitGroup,
} from '../../lib/meteorWaitlist'
import { getDeviceId, mutate, updateTask } from '../../lib/ops'
import { addReminder, deleteReminder, sortReminders, updateReminder } from '../../lib/reminders'
import { currentUserId } from '../../lib/sharing'
import type { Due, Priority, Project, Reminder, Task, TaskLocation } from '../../lib/types'
import { deadlineUndoable, estimateUndoable, locationUndoable, priorityUndoable, recurrenceUndoable } from '../../lib/undoActions'
import { assigneeWithUndo, moveWithUndo, setDueWithUndo } from '../undoable'
import { taskDetailCopy } from './meteorTaskDetailCopy'

export interface DraftReminderItem {
  key: string
  existingId?: string
  civil: string
  urgent: boolean
  scope: ReminderScope
  deliveredAt?: number | null
  dismissedAt?: number | null
}

export interface TaskDetailDraft {
  title: string
  completed: boolean
  projectId: string | null
  assigneeId: string | null
  labels: string[]
  description: string
  due: Due | null
  waitGroup: string
  recurrence: string | null
  deadline: string | null
  reminders: DraftReminderItem[]
  urgentPush: boolean
  location: TaskLocation | null
  priority: Priority
  estimateMinutes: number | null
  blockedBy: string[]
}

export function defaultReminderCivilForDue(due: Due | null | undefined, zone: string, now = Date.now()): string {
  const local = localDueOf(due ?? null, zone)
  if (local?.date) {
    if (local.time && due) {
      const ms = dueToInstant(due, zone)
      if (Number.isFinite(ms)) return formatAbsoluteReminderAt(ms, zone)
    }
    return `${local.date}T09:00`
  }
  return defaultCaptureReminderAt(now, zone)
}

export function reminderCivilForRow(rem: Reminder, due: Due | null | undefined, zone: string): string {
  if (typeof rem.fire_at === 'number' && Number.isFinite(rem.fire_at) && rem.fire_at > 0) {
    return formatAbsoluteReminderAt(rem.fire_at, zone)
  }
  return defaultReminderCivilForDue(due, zone)
}

export function filterTimeReminders(rows: readonly Reminder[]): Reminder[] {
  return sortReminders(rows.filter((r) => !r.deleted_at && r.kind !== 'arrive' && r.kind !== 'leave'))
}

export function buildTaskDetailDraft(
  task: Task,
  reminderRows: readonly Reminder[],
  prefs: MeteorSchedulePrefs,
  zone: string,
): TaskDetailDraft {
  const rawLoc = locationOf(task)
  const currentLoc = rawLoc && rawLoc !== 'encrypted' ? { ...rawLoc } : null
  const timeRems = filterTimeReminders(reminderRows)
  return {
    title: task.title,
    completed: !!task.completed_at,
    projectId: task.project_id ?? null,
    assigneeId: task.assignee_id ?? null,
    labels: [...task.labels],
    description: task.description ?? '',
    due: task.due ? { ...task.due } : null,
    waitGroup: resolveWaitGroupId(task.wait_group, prefs),
    recurrence: task.recurrence ?? null,
    deadline: task.deadline ?? null,
    reminders: timeRems.map((r) => ({
      key: r.id,
      existingId: r.id,
      civil: reminderCivilForRow(r, task.due, zone),
      urgent: !!r.urgent,
      scope: r.only_device ? 'device' : 'sync',
      deliveredAt: r.delivered_at ?? null,
      dismissedAt: r.dismissed_at ?? null,
    })),
    urgentPush: !!readUrgentPush(task),
    location: currentLoc,
    priority: task.priority,
    estimateMinutes: task.estimate_minutes ?? null,
    blockedBy: [...(task.blocked_by ?? [])],
  }
}

function sameStringSetInOrder(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function sameDue(a: Due | null, b: Due | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.date === b.date && (a.time ?? '') === (b.time ?? '') && (a.tz ?? '') === (b.tz ?? '')
}

function sameLocation(a: TaskLocation | null, b: TaskLocation | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    (a.name ?? '') === (b.name ?? '') &&
    (a.address ?? '') === (b.address ?? '') &&
    (a.lat ?? null) === (b.lat ?? null) &&
    (a.lon ?? null) === (b.lon ?? null)
  )
}

function sameReminders(a: readonly DraftReminderItem[], b: readonly DraftReminderItem[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (
      (x.existingId ?? '') !== (y.existingId ?? '') ||
      x.civil !== y.civil ||
      x.urgent !== y.urgent ||
      x.scope !== y.scope
    ) {
      return false
    }
  }
  return true
}

export function areTaskDetailDraftsEqual(a: TaskDetailDraft, b: TaskDetailDraft): boolean {
  const titleA = a.title.trim() || b.title.trim()
  const titleB = b.title.trim()
  return (
    titleA === titleB &&
    a.completed === b.completed &&
    a.projectId === b.projectId &&
    a.assigneeId === b.assigneeId &&
    sameStringSetInOrder(a.labels, b.labels) &&
    a.description === b.description &&
    sameDue(a.due, b.due) &&
    (a.due ? true : a.waitGroup === b.waitGroup) &&
    (a.recurrence ?? null) === (b.recurrence ?? null) &&
    (a.deadline ?? null) === (b.deadline ?? null) &&
    sameReminders(a.reminders, b.reminders) &&
    a.urgentPush === b.urgentPush &&
    sameLocation(a.location, b.location) &&
    a.priority === b.priority &&
    a.estimateMinutes === b.estimateMinutes &&
    sameStringSetInOrder(a.blockedBy, b.blockedBy)
  )
}

export interface CommitTaskDetailOptions {
  task: Task
  reminderRows: readonly Reminder[]
  draft: TaskDetailDraft
  prefs: MeteorSchedulePrefs
  zone: string
  projects: readonly Project[]
  toggleComplete: (task: Task) => void | Promise<unknown>
  onMovedId?: (newId: string) => void
}

export async function commitTaskDetailDraft({
  task,
  reminderRows,
  draft,
  prefs,
  zone,
  projects,
  toggleComplete,
  onMovedId,
}: CommitTaskDetailOptions): Promise<string> {
  const base = buildTaskDetailDraft(task, reminderRows, prefs, zone)
  const today = logicalToday()
  let targetTaskId = task.id

  // 1. Project move first (a cross-boundary move can re-key the task id).
  if (draft.projectId !== base.projectId) {
    const targetName = draft.projectId
      ? projects.find((p) => p.id === draft.projectId)?.name ?? ''
      : taskDetailCopy.noProjectOption
    const movedId = await moveWithUndo(targetTaskId, draft.projectId, targetName)
    if (movedId && movedId !== targetTaskId) {
      targetTaskId = movedId
      onMovedId?.(movedId)
    }
  }

  // 2. Title, notes, labels, and blockers batch update.
  const cleanTitle = draft.title.trim() || task.title
  const directPatch: Partial<Task> = {}
  if (cleanTitle !== task.title) directPatch.title = cleanTitle
  if (draft.description !== base.description) directPatch.description = draft.description
  if (!sameStringSetInOrder(draft.labels, base.labels)) directPatch.labels = [...draft.labels]
  if (!sameStringSetInOrder(draft.blockedBy, base.blockedBy)) directPatch.blocked_by = [...draft.blockedBy]
  if (Object.keys(directPatch).length > 0) {
    await updateTask(targetTaskId, directPatch)
  }

  // 3. Assignee (only meaningful inside shared projects).
  if (draft.assigneeId !== base.assigneeId && draft.projectId !== null) {
    await assigneeWithUndo(targetTaskId, draft.assigneeId)
  }

  // 4. Schedule / Waitlist transition & recurrence / deadline.
  if (!sameDue(draft.due, base.due)) {
    if (!draft.due) {
      if ((base.recurrence ?? null) !== null) {
        await recurrenceUndoable(targetTaskId, null, { today })
      }
      await moveTaskToWaitlist(targetTaskId, draft.waitGroup)
    } else if (!base.due) {
      await scheduleWaitlistTask(targetTaskId, draft.due)
    } else {
      await setDueWithUndo(targetTaskId, draft.due)
    }
  } else if (!draft.due && draft.waitGroup !== base.waitGroup) {
    await setTaskWaitGroup(targetTaskId, draft.waitGroup)
  }

  if (draft.due && (draft.recurrence ?? null) !== (base.recurrence ?? null)) {
    await recurrenceUndoable(targetTaskId, draft.recurrence || null, { today })
  }

  if ((draft.deadline ?? null) !== (base.deadline ?? null)) {
    await deadlineUndoable(targetTaskId, draft.deadline || null)
  }

  // 5. Location, priority, estimate.
  if (!sameLocation(draft.location, base.location)) {
    await locationUndoable(targetTaskId, draft.location)
  }
  if (draft.priority !== base.priority) {
    await priorityUndoable(targetTaskId, draft.priority)
  }
  if (draft.estimateMinutes !== base.estimateMinutes) {
    await estimateUndoable(targetTaskId, draft.estimateMinutes)
  }

  // 6. Reminders diff (delete removed, update retained, add new).
  if (!sameReminders(draft.reminders, base.reminders) || targetTaskId !== task.id) {
    const existingRems = filterTimeReminders(reminderRows)
    const existingMap = new Map(existingRems.map((r) => [r.id, r]))
    const keptIds = new Set(
      targetTaskId === task.id
        ? draft.reminders.map((r) => r.existingId).filter((id): id is string => !!id)
        : [],
    )
    for (const oldRem of existingRems) {
      if (!keptIds.has(oldRem.id)) {
        await deleteReminder(oldRem.id)
      }
    }
    const needDeviceId = draft.reminders.some((r) => r.scope === 'device')
    const devId = needDeviceId ? await getDeviceId() : ''

    for (const item of draft.reminders) {
      const fireAt = parseAbsoluteReminderAt(item.civil, zone) ?? Date.now() + 3_600_000
      const onlyDevice = item.scope === 'device' ? devId : ''
      const prev = targetTaskId === task.id && item.existingId ? existingMap.get(item.existingId) : undefined
      if (!prev) {
        await addReminder(targetTaskId, {
          kind: 'absolute',
          fire_at: fireAt,
          urgent: item.urgent,
          only_device: onlyDevice,
        })
      } else {
        const prevCivil = reminderCivilForRow(prev, task.due, zone)
        const prevScope: ReminderScope = prev.only_device ? 'device' : 'sync'
        if (prev.kind !== 'absolute' || prevCivil !== item.civil) {
          await updateReminder(prev.id, { kind: 'absolute', fire_at: fireAt })
        }
        if (!!prev.urgent !== item.urgent || prevScope !== item.scope) {
          await mutate('reminder', prev.id, { urgent: item.urgent, only_device: onlyDevice })
        }
      }
    }
  }

  // 7. Shared-project collaborative urgent push.
  if (draft.urgentPush !== base.urgentPush && draft.projectId !== null) {
    const me = await currentUserId()
    if (me) {
      await mutate('task', targetTaskId, { urgent_push: draft.urgentPush ? createUrgentPush(me) : '' })
    }
  }

  // 8. Completion state toggle last so edits apply cleanly before completing.
  if (draft.completed !== base.completed) {
    await toggleComplete({ ...task, id: targetTaskId })
  }

  return targetTaskId
}
