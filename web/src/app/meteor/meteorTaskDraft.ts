// Buffered draft model, per-field concurrent rebase/conflict detection &
// atomic diff-only commit helper for MeteorTaskDetail (R29 + P0-1 + P0-3 + P1-2 + P1-8).
import { dueToInstant, localDueOf, logicalToday } from '../../lib/dates'
import { locationOf } from '../../lib/locations'
import { learnSavedEdits } from '../../lib/meteorLearning'
import { formatRecurrenceChinese } from '../../lib/meteorRecurrence'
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
import { resettable } from '../../lib/moduleState'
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
  kind?: 'absolute' | 'relative'
  /** Minutes before due (non-negative lead minutes in UI, written as negative offset_minutes). */
  offsetMinutes?: number | null
  civil: string
  urgent: boolean
  scope: ReminderScope
  /** Exact target device ID when scope === 'device' ('' when sync or newly created on this device). */
  onlyDevice?: string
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

export type DraftFieldKey = keyof TaskDetailDraft

export const SCALAR_DRAFT_FIELDS: readonly Exclude<DraftFieldKey, 'reminders'>[] = [
  'title',
  'completed',
  'projectId',
  'assigneeId',
  'labels',
  'description',
  'due',
  'waitGroup',
  'recurrence',
  'deadline',
  'urgentPush',
  'location',
  'priority',
  'estimateMinutes',
  'blockedBy',
]

export interface DraftFieldConflict {
  field: DraftFieldKey
  label: string
  remoteSummary: string
  remoteValue: TaskDetailDraft[DraftFieldKey]
}

export interface DetailDraftSession {
  taskId: string
  baseline: TaskDetailDraft
  baselineRemindersLoaded: boolean
  draft: TaskDetailDraft
  dirtyFields: DraftFieldKey[]
  conflicts: DraftFieldConflict[]
}

// In-memory handoff map for Drawer <-> Wide Page layout switches (P1-2).
// Never persisted to storage; explicit Close/Back never stashes here.
const handoffDrafts = new Map<string, DetailDraftSession>()

resettable('meteor:taskDraftHandoff', () => {
  handoffDrafts.clear()
})

export function stashDetailDraftHandoff(session: DetailDraftSession): void {
  handoffDrafts.set(session.taskId, session)
}

export function consumeDetailDraftHandoff(taskId: string): DetailDraftSession | null {
  const hit = handoffDrafts.get(taskId) ?? null
  if (hit) handoffDrafts.delete(taskId)
  return hit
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

export function previewRelativeClock(due: Due | null | undefined, leadMinutes: number, zone: string): string {
  if (!due?.date) return ''
  const dueMs = dueToInstant(due, zone)
  if (!Number.isFinite(dueMs)) return ''
  const fireMs = dueMs - Math.max(0, Math.round(leadMinutes)) * 60_000
  const civil = formatAbsoluteReminderAt(fireMs, zone)
  const [date, time = ''] = civil.split('T')
  const localDue = localDueOf(due, zone)
  if (!time) return ''
  return localDue?.date && date !== localDue.date ? `${date.slice(5)} ${time}` : time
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
    reminders: timeRems.map((r) => {
      const only = (r.only_device ?? '').trim()
      return {
        key: r.id,
        existingId: r.id,
        kind: r.kind === 'relative' ? 'relative' : 'absolute',
        offsetMinutes: r.kind === 'relative' ? Math.max(0, -(r.offset_minutes ?? 0)) : null,
        civil: reminderCivilForRow(r, task.due, zone),
        urgent: !!r.urgent,
        scope: only ? 'device' : 'sync',
        onlyDevice: only,
        deliveredAt: r.delivered_at ?? null,
        dismissedAt: r.dismissed_at ?? null,
      }
    }),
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

function sameReminderItem(x: DraftReminderItem, y: DraftReminderItem): boolean {
  return (
    (x.existingId ?? '') === (y.existingId ?? '') &&
    (x.kind ?? 'absolute') === (y.kind ?? 'absolute') &&
    (x.offsetMinutes ?? null) === (y.offsetMinutes ?? null) &&
    x.civil === y.civil &&
    x.urgent === y.urgent &&
    x.scope === y.scope &&
    (x.onlyDevice ?? '') === (y.onlyDevice ?? '')
  )
}

function sameReminders(a: readonly DraftReminderItem[], b: readonly DraftReminderItem[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (!sameReminderItem(a[i], b[i])) return false
  }
  return true
}

export function isDraftFieldEqual<K extends DraftFieldKey>(
  field: K,
  a: TaskDetailDraft,
  b: TaskDetailDraft,
): boolean {
  switch (field) {
    case 'title':
      return (a.title.trim() || b.title.trim()) === b.title.trim()
    case 'labels':
      return sameStringSetInOrder(a.labels, b.labels)
    case 'blockedBy':
      return sameStringSetInOrder(a.blockedBy, b.blockedBy)
    case 'due':
      return sameDue(a.due, b.due)
    case 'waitGroup':
      return a.due && b.due ? true : a.waitGroup === b.waitGroup
    case 'recurrence':
      return (a.recurrence ?? null) === (b.recurrence ?? null)
    case 'deadline':
      return (a.deadline ?? null) === (b.deadline ?? null)
    case 'reminders':
      return sameReminders(a.reminders, b.reminders)
    case 'location':
      return sameLocation(a.location, b.location)
    default:
      return a[field] === b[field]
  }
}

export function areTaskDetailDraftsEqual(a: TaskDetailDraft, b: TaskDetailDraft): boolean {
  for (const field of SCALAR_DRAFT_FIELDS) {
    if (!isDraftFieldEqual(field, a, b)) return false
  }
  return isDraftFieldEqual('reminders', a, b)
}

const FIELD_LABELS: Record<DraftFieldKey, string> = {
  title: '标题',
  completed: '完成状态',
  projectId: '归属项目',
  assigneeId: '负责人',
  labels: '分类标签',
  description: '备注',
  due: '时间',
  waitGroup: '待安排分类',
  recurrence: '重复周期',
  deadline: '截止日期',
  reminders: '提醒设置',
  urgentPush: '协作紧急推送',
  location: '地点',
  priority: '优先级',
  estimateMinutes: '预计耗时',
  blockedBy: '前置依赖',
}

function summarizeDraftField(field: DraftFieldKey, draft: TaskDetailDraft, zone: string): string {
  switch (field) {
    case 'title':
      return draft.title || '（空）'
    case 'completed':
      return draft.completed ? '已完成' : '未完成'
    case 'description':
      return draft.description.trim() ? `「${draft.description.trim().slice(0, 24)}」` : '（清空）'
    case 'due': {
      const loc = localDueOf(draft.due, zone)
      if (!loc?.date) return '待安排'
      const [y, m, d] = loc.date.split('-').map(Number)
      return loc.time ? `${y} 年 ${m} 月 ${d} 日 ${loc.time}` : `${y} 年 ${m} 月 ${d} 日`
    }
    case 'recurrence':
      return formatRecurrenceChinese(draft.recurrence)
    case 'deadline':
      return draft.deadline || '无截止日期'
    case 'reminders':
      return draft.reminders.length ? `${draft.reminders.length} 条提醒` : '不提醒'
    case 'location':
      return draft.location?.name || draft.location?.address || '无地点'
    case 'priority':
      return `P${draft.priority}`
    case 'estimateMinutes':
      return draft.estimateMinutes ? `${draft.estimateMinutes} 分钟` : '未设置'
    case 'urgentPush':
      return draft.urgentPush ? '紧急推送' : '普通通知'
    default:
      return '新值'
  }
}

export function createDraftSession(
  taskId: string,
  liveDraft: TaskDetailDraft,
  remindersLoaded: boolean,
): DetailDraftSession {
  return {
    taskId,
    baseline: liveDraft,
    baselineRemindersLoaded: remindersLoaded,
    draft: liveDraft,
    dirtyFields: [],
    conflicts: [],
  }
}

/** Apply a local user edit patch and accurately update per-field dirty tracking. */
export function applyLocalDraftPatch(
  session: DetailDraftSession,
  patch: Partial<TaskDetailDraft>,
): DetailDraftSession {
  const nextDraft: TaskDetailDraft = { ...session.draft, ...patch }
  const dirty = new Set<DraftFieldKey>(session.dirtyFields)
  for (const key of Object.keys(patch) as DraftFieldKey[]) {
    if (isDraftFieldEqual(key, nextDraft, session.baseline)) dirty.delete(key)
    else dirty.add(key)
  }
  const nextConflicts = session.conflicts.filter((c) => dirty.has(c.field))
  return {
    ...session,
    draft: nextDraft,
    dirtyFields: [...dirty],
    conflicts: nextConflicts,
  }
}

/** Merge live DB changes (from another tab or sync) into an active draft session:
 *  - Untouched fields silently rebase to the latest remote value.
 *  - Reminders merge by ID so another tab's newly added reminder is never lost.
 *  - Same-field concurrent edits surface an explicit conflict instead of clobbering. */
export function rebaseDraftSession(
  session: DetailDraftSession,
  liveDraft: TaskDetailDraft,
  remindersLoaded: boolean,
  zone: string,
): DetailDraftSession {
  const nextBaseline: TaskDetailDraft = { ...session.baseline }
  const nextDraft: TaskDetailDraft = { ...session.draft }
  const dirty = new Set<DraftFieldKey>(session.dirtyFields)
  const conflictMap = new Map<DraftFieldKey, DraftFieldConflict>(session.conflicts.map((c) => [c.field, c]))

  for (const field of SCALAR_DRAFT_FIELDS) {
    const remoteChanged = !isDraftFieldEqual(field, liveDraft, session.baseline)
    if (!remoteChanged) continue
    if (!dirty.has(field)) {
      ;(nextDraft as unknown as Record<string, unknown>)[field] = liveDraft[field]
      ;(nextBaseline as unknown as Record<string, unknown>)[field] = liveDraft[field]
      conflictMap.delete(field)
    } else if (isDraftFieldEqual(field, session.draft, liveDraft)) {
      ;(nextBaseline as unknown as Record<string, unknown>)[field] = liveDraft[field]
      dirty.delete(field)
      conflictMap.delete(field)
    } else {
      conflictMap.set(field, {
        field,
        label: FIELD_LABELS[field],
        remoteSummary: summarizeDraftField(field, liveDraft, zone),
        remoteValue: liveDraft[field],
      })
    }
  }

  let nextRemLoaded = session.baselineRemindersLoaded
  if (remindersLoaded) {
    if (!session.baselineRemindersLoaded) {
      nextBaseline.reminders = liveDraft.reminders
      if (!dirty.has('reminders')) {
        nextDraft.reminders = liveDraft.reminders
      } else {
        // User edited reminders before initial rows finished loading: keep local additions alongside remote rows.
        const localIds = new Set(session.draft.reminders.map((r) => r.existingId).filter(Boolean))
        const missingRemote = liveDraft.reminders.filter((r) => r.existingId && !localIds.has(r.existingId))
        nextDraft.reminders = [...session.draft.reminders, ...missingRemote]
      }
      nextRemLoaded = true
    } else if (!sameReminders(liveDraft.reminders, session.baseline.reminders)) {
      if (!dirty.has('reminders')) {
        nextDraft.reminders = liveDraft.reminders
        nextBaseline.reminders = liveDraft.reminders
        conflictMap.delete('reminders')
      } else {
        // Merge by ID: preserve newly created remote reminders that didn't exist in baseline!
        const baseById = new Map(session.baseline.reminders.filter((r) => r.existingId).map((r) => [r.existingId!, r]))
        const draftById = new Map(session.draft.reminders.filter((r) => r.existingId).map((r) => [r.existingId!, r]))
        const liveById = new Map(liveDraft.reminders.filter((r) => r.existingId).map((r) => [r.existingId!, r]))
        let hasRemConflict = false
        for (const [id, liveRem] of liveById) {
          const baseRem = baseById.get(id)
          const localRem = draftById.get(id)
          if (baseRem && !sameReminderItem(liveRem, baseRem)) {
            if (!localRem || !sameReminderItem(localRem, baseRem)) hasRemConflict = true
          }
        }
        for (const [id, baseRem] of baseById) {
          if (!liveById.has(id)) {
            const localRem = draftById.get(id)
            if (localRem && !sameReminderItem(localRem, baseRem)) hasRemConflict = true
          }
        }
        if (hasRemConflict) {
          conflictMap.set('reminders', {
            field: 'reminders',
            label: FIELD_LABELS.reminders,
            remoteSummary: summarizeDraftField('reminders', liveDraft, zone),
            remoteValue: liveDraft.reminders,
          })
        } else {
          // Non-conflicting reminder merge: adopt brand-new remote reminders into both baseline & draft.
          const mergedDraft = session.draft.reminders.filter((r) => !r.existingId || liveById.has(r.existingId))
          const mergedIds = new Set(mergedDraft.map((r) => r.existingId).filter(Boolean))
          for (const liveRem of liveDraft.reminders) {
            if (liveRem.existingId && !baseById.has(liveRem.existingId) && !mergedIds.has(liveRem.existingId)) {
              mergedDraft.push(liveRem)
            }
          }
          nextDraft.reminders = mergedDraft
          nextBaseline.reminders = liveDraft.reminders
          if (sameReminders(mergedDraft, liveDraft.reminders)) dirty.delete('reminders')
          conflictMap.delete('reminders')
        }
      }
    }
  }

  return {
    taskId: session.taskId,
    baseline: nextBaseline,
    baselineRemindersLoaded: nextRemLoaded,
    draft: nextDraft,
    dirtyFields: [...dirty],
    conflicts: [...conflictMap.values()],
  }
}

export function resolveDraftConflict(
  session: DetailDraftSession,
  field: DraftFieldKey,
  choice: 'remote' | 'local',
): DetailDraftSession {
  const conflict = session.conflicts.find((c) => c.field === field)
  if (!conflict) return session
  const nextBaseline: TaskDetailDraft = { ...session.baseline, [field]: conflict.remoteValue }
  const nextDraft: TaskDetailDraft =
    choice === 'remote' ? { ...session.draft, [field]: conflict.remoteValue } : session.draft
  const dirty = new Set<DraftFieldKey>(session.dirtyFields)
  if (choice === 'remote' || isDraftFieldEqual(field, nextDraft, nextBaseline)) dirty.delete(field)
  else dirty.add(field)
  return {
    ...session,
    baseline: nextBaseline,
    draft: nextDraft,
    dirtyFields: [...dirty],
    conflicts: session.conflicts.filter((c) => c.field !== field),
  }
}

/** Validate repeating relative reminders before saving so post-due times are
 *  rejected explicitly instead of silently clamped to 0 (P1-8). */
export function validateTaskDetailDraft(draft: TaskDetailDraft, zone: string): string {
  const recurringNow = !!(draft.due && draft.recurrence?.trim())
  if (!recurringNow || !draft.due) return ''
  const dueMs = dueToInstant(draft.due, zone)
  for (const item of draft.reminders) {
    if (typeof item.offsetMinutes === 'number' && Number.isFinite(item.offsetMinutes)) {
      if (item.offsetMinutes < 0) return taskDetailCopy.relativePostDueError
      continue
    }
    const absMs = parseAbsoluteReminderAt(item.civil, zone)
    if (Number.isFinite(dueMs) && absMs !== null && absMs > dueMs) {
      return taskDetailCopy.relativePostDueError
    }
  }
  return ''
}

export interface CommitTaskDetailOptions {
  task: Task
  reminderRows: readonly Reminder[]
  draft: TaskDetailDraft
  /** Opening baseline snapshot; when provided, only fields changed relative to baseline are written (P0-1). */
  baseline?: TaskDetailDraft
  /** Explicit per-field dirty list (optional; defaults to diffing draft against baseline). */
  dirtyFields?: readonly DraftFieldKey[]
  /** When false, skip reminder mutations so unloaded reminders are never deleted (P0-1). */
  remindersLoaded?: boolean
  prefs: MeteorSchedulePrefs
  zone: string
  projects: readonly Project[]
  toggleComplete: (task: Task) => void | Promise<unknown>
  onMovedId?: (newId: string) => void
}

function resolveRelativeLeadMinutes(item: DraftReminderItem, due: Due, zone: string): number {
  if (typeof item.offsetMinutes === 'number' && Number.isFinite(item.offsetMinutes)) {
    if (item.offsetMinutes < 0) throw new Error(taskDetailCopy.relativePostDueError)
    return Math.min(525600, Math.round(item.offsetMinutes))
  }
  const dueMs = dueToInstant(due, zone)
  const absMs = parseAbsoluteReminderAt(item.civil, zone)
  if (Number.isFinite(dueMs) && absMs !== null) {
    if (absMs > dueMs) throw new Error(taskDetailCopy.relativePostDueError)
    return Math.min(525600, Math.round((dueMs - absMs) / 60_000))
  }
  return 0
}

export async function commitTaskDetailDraft({
  task,
  reminderRows,
  draft,
  baseline,
  dirtyFields,
  remindersLoaded = true,
  prefs,
  zone,
  projects,
  toggleComplete,
  onMovedId,
}: CommitTaskDetailOptions): Promise<string> {
  const validationError = validateTaskDetailDraft(draft, zone)
  if (validationError) throw new Error(validationError)

  const liveBase = buildTaskDetailDraft(task, reminderRows, prefs, zone)
  const base = baseline ?? liveBase
  const dirty = dirtyFields ? new Set<DraftFieldKey>(dirtyFields) : null
  const isChanged = <K extends DraftFieldKey>(field: K): boolean =>
    dirty ? dirty.has(field) && !isDraftFieldEqual(field, draft, base) : !isDraftFieldEqual(field, draft, base)

  const today = logicalToday()
  let targetTaskId = task.id

  // 1. Project move first (a cross-boundary move can re-key the task id).
  if (isChanged('projectId') && draft.projectId !== liveBase.projectId) {
    const targetName = draft.projectId
      ? projects.find((p) => p.id === draft.projectId)?.name ?? ''
      : taskDetailCopy.noProjectOption
    const movedId = await moveWithUndo(targetTaskId, draft.projectId, targetName)
    if (movedId && movedId !== targetTaskId) {
      targetTaskId = movedId
      onMovedId?.(movedId)
    }
  }

  // 2. Title, notes, labels, and blockers batch update (strictly touched fields only).
  const directPatch: Partial<Task> = {}
  if (isChanged('title')) {
    const cleanTitle = draft.title.trim() || task.title
    if (cleanTitle !== task.title) directPatch.title = cleanTitle
  }
  if (isChanged('description') && draft.description !== liveBase.description) {
    directPatch.description = draft.description
  }
  if (isChanged('labels') && !sameStringSetInOrder(draft.labels, liveBase.labels)) {
    directPatch.labels = [...draft.labels]
  }
  if (isChanged('blockedBy') && !sameStringSetInOrder(draft.blockedBy, liveBase.blockedBy)) {
    directPatch.blocked_by = [...draft.blockedBy]
  }
  if (Object.keys(directPatch).length > 0) {
    await updateTask(targetTaskId, directPatch)
  }

  // 3. Assignee (only meaningful inside shared projects).
  const effectiveProjectId = isChanged('projectId') ? draft.projectId : liveBase.projectId
  if (isChanged('assigneeId') && draft.assigneeId !== liveBase.assigneeId && effectiveProjectId !== null) {
    await assigneeWithUndo(targetTaskId, draft.assigneeId)
  }

  // 4. Schedule / Waitlist transition & recurrence / deadline (only if user touched them!).
  const effectiveDue = isChanged('due') ? draft.due : liveBase.due
  if (isChanged('due') && !sameDue(draft.due, liveBase.due)) {
    if (!draft.due) {
      if ((liveBase.recurrence ?? null) !== null) {
        await recurrenceUndoable(targetTaskId, null, { today })
      }
      await moveTaskToWaitlist(targetTaskId, draft.waitGroup)
    } else if (!liveBase.due) {
      await scheduleWaitlistTask(targetTaskId, draft.due)
    } else {
      await setDueWithUndo(targetTaskId, draft.due)
    }
  } else if (!effectiveDue && isChanged('waitGroup') && draft.waitGroup !== liveBase.waitGroup) {
    await setTaskWaitGroup(targetTaskId, draft.waitGroup)
  }

  const recurrenceChanged = isChanged('recurrence') && (draft.recurrence ?? null) !== (liveBase.recurrence ?? null)
  if (effectiveDue && recurrenceChanged) {
    await recurrenceUndoable(targetTaskId, draft.recurrence || null, { today })
  }

  if (isChanged('deadline') && (draft.deadline ?? null) !== (liveBase.deadline ?? null)) {
    await deadlineUndoable(targetTaskId, draft.deadline || null)
  }

  // 5. Location, priority, estimate.
  if (isChanged('location') && !sameLocation(draft.location, liveBase.location)) {
    await locationUndoable(targetTaskId, draft.location)
  }
  if (isChanged('priority') && draft.priority !== liveBase.priority) {
    await priorityUndoable(targetTaskId, draft.priority)
  }
  let duration: number | undefined
  let lead: number | undefined
  let fireAtEdited: number | undefined
  if (isChanged('estimateMinutes') && draft.estimateMinutes !== liveBase.estimateMinutes) {
    const saved = await estimateUndoable(targetTaskId, draft.estimateMinutes)
    if (saved.entry && draft.estimateMinutes) duration = draft.estimateMinutes
  }

  // 6. Reminders merge by ID (skip completely if reminders were not yet loaded!).
  const effectiveRecurrence = recurrenceChanged ? draft.recurrence : liveBase.recurrence
  const recurringNow = !!(effectiveDue && effectiveRecurrence?.trim())
  const remindersDirty = isChanged('reminders')
  if (remindersLoaded && (remindersDirty || targetTaskId !== task.id || (recurrenceChanged && draft.reminders.length > 0))) {
    const liveRems = filterTimeReminders(reminderRows)
    const liveMap = new Map(liveRems.map((r) => [r.id, r]))
    const baseIds = new Set(base.reminders.map((r) => r.existingId).filter((id): id is string => !!id))
    const baseMap = new Map(base.reminders.filter((r) => r.existingId).map((r) => [r.existingId!, r]))
    const keptIds = new Set(
      targetTaskId === task.id
        ? draft.reminders.map((r) => r.existingId).filter((id): id is string => !!id)
        : [],
    )
    // Only delete reminders that existed in baseline AND were explicitly removed from draft;
    // never delete a brand-new reminder created concurrently by another tab (P0-1)!
    for (const oldRem of liveRems) {
      const wasInBaseline = baseIds.has(oldRem.id)
      if ((wasInBaseline && !keptIds.has(oldRem.id)) || (targetTaskId !== task.id && wasInBaseline)) {
        await deleteReminder(oldRem.id)
      }
    }

    const needDeviceId = draft.reminders.some((r) => r.scope === 'device' && !r.onlyDevice?.trim())
    const devId = needDeviceId ? await getDeviceId() : ''

    for (const item of draft.reminders) {
      const prev = targetTaskId === task.id && item.existingId ? liveMap.get(item.existingId) : undefined
      const baseItem = item.existingId ? baseMap.get(item.existingId) : undefined
      const itemEdited = !baseItem || !sameReminderItem(item, baseItem) || recurrenceChanged || targetTaskId !== task.id
      if (prev && !itemEdited) continue

      const useRelative = recurringNow || item.kind === 'relative'
      // P0-3: preserve original device ID when scope === 'device' instead of silently hijacking to current device!
      const onlyDevice = item.scope === 'device' ? (item.onlyDevice?.trim() || devId) : ''

      if (useRelative && effectiveDue) {
        const leadMin = resolveRelativeLeadMinutes(item, effectiveDue, zone)
        const offsetMinutes = leadMin === 0 ? 0 : -leadMin
        if (remindersDirty && item.kind === 'relative' && baseItem?.offsetMinutes !== item.offsetMinutes
          && prev?.offset_minutes !== offsetMinutes) lead = leadMin
        if (!prev) {
          await addReminder(targetTaskId, {
            kind: 'relative',
            offset_minutes: offsetMinutes,
            urgent: item.urgent,
            only_device: onlyDevice,
          })
        } else {
          if (prev.kind !== 'relative' || (prev.offset_minutes ?? 0) !== offsetMinutes) {
            await updateReminder(prev.id, { kind: 'relative', offset_minutes: offsetMinutes })
          }
          if (!!prev.urgent !== item.urgent || (prev.only_device ?? '').trim() !== onlyDevice) {
            await mutate('reminder', prev.id, { urgent: item.urgent, only_device: onlyDevice })
          }
        }
      } else {
        const fireAt = parseAbsoluteReminderAt(item.civil, zone) ?? Date.now() + 3_600_000
        if (remindersDirty && baseItem?.civil !== item.civil && prev?.fire_at !== fireAt
          && item.civil !== defaultReminderCivilForDue(effectiveDue, zone)) fireAtEdited = fireAt
        if (!prev) {
          await addReminder(targetTaskId, {
            kind: 'absolute',
            fire_at: fireAt,
            urgent: item.urgent,
            only_device: onlyDevice,
          })
        } else {
          const prevCivil = reminderCivilForRow(prev, task.due, zone)
          if (prev.kind !== 'absolute' || prevCivil !== item.civil) {
            await updateReminder(prev.id, { kind: 'absolute', fire_at: fireAt })
          }
          if (!!prev.urgent !== item.urgent || (prev.only_device ?? '').trim() !== onlyDevice) {
            await mutate('reminder', prev.id, { urgent: item.urgent, only_device: onlyDevice })
          }
        }
      }
    }
  }

  // 7. Shared-project collaborative urgent push.
  if (isChanged('urgentPush') && draft.urgentPush !== liveBase.urgentPush && effectiveProjectId !== null) {
    const me = await currentUserId()
    if (me) {
      await mutate('task', targetTaskId, { urgent_push: draft.urgentPush ? createUrgentPush(me) : '' })
    }
  }

  // 8. Completion state toggle last — ONLY if user actually toggled completion on this tab (P0-1).
  if (isChanged('completed') && draft.completed !== liveBase.completed) {
    await toggleComplete({ ...task, id: targetTaskId })
  }

  // Only after the entire manual edit succeeded. Moving, changing series and
  // merging several reminders cannot identify an independent preference.
  if (targetTaskId === task.id && !isChanged('projectId') && !recurrenceChanged && !task.series_id && !task.recurrence) {
    const single = draft.reminders.length === 1
    if (duration || (single && (lead || fireAtEdited))) {
      void learnSavedEdits([{ taskId: task.id, duration, ...(single ? { lead, fireAt: fireAtEdited } : {}) }])
    }
  }
  return targetTaskId
}
