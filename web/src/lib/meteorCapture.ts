// Chinese capture writes the same records as Quick Add. A category is a personal
// label, never a project: a model must not choose who gets to see these tasks.
import type { CaptureTask } from '../meteor/parse'
import type { ProposedChange } from './assistantTypes'
import { addDaysISO, dueFromView, instantToLocalDue, isKnownZone } from './dates'
import { db } from './db'
import { MAX_DEFAULT_OFFSET } from './defaultReminder'
import { MAX_BLOCKED_BY, reaches } from './dependencies'
import { readJSON, writeJSON } from './deviceStorage'
import { uuid } from './ids'
import { labelKey, LABEL_PALETTE } from './labels'
import { makeLocation } from './locations'
import { effectiveRescheduleDate, readScheduleLink, serializeScheduleLink, wouldAnchorCycle, type ScheduleLink } from './meteorLinks'
import type { ReviewedDraft } from './meteorMatch'
import {
  createUrgentPush,
  detectDevicePlatform,
  markUrgentSeen,
  parseAbsoluteReminderAt,
  readUrgentPush,
  setDeviceAcceptUrgent,
  supportsUrgentAlarms,
} from './meteorReminders'
import { DEFAULT_WAIT_GROUP } from './meteorWaitlist'
import { getDeviceId, planNewTasks, type NewTaskInput } from './ops'
import { parseRule } from './recurrence'
import { relativeFireAt } from './reminderTime'
import { isReusable } from './reusable'
import { seriesDateRefusal } from './seriesDates'
import { assignableIn, canEditTask, currentUserId, membershipMap, scopeOf } from './sharing'
import type { Due, Membership, Task } from './types'
import { applyBatch } from './undo'
import { preferredPlacement } from './userPrefs'
import { Partition, projectsIn, readWorkspaceState, workspaceIdFor } from './workspaces'

const CAPTURE_ZONE = 'Asia/Shanghai'

export type CaptureWriteScope =
  | { kind: 'all' }
  | { kind: 'project'; projectId: string }
  | { kind: 'collab' }

export function isTaskWritableInScope(
  task: Pick<Task, 'project_id'>,
  memberships: Map<string, Membership>,
  writeScope?: CaptureWriteScope,
): boolean {
  if (!canEditTask(task, memberships)) return false
  if (!writeScope || writeScope.kind === 'all') return true
  if (writeScope.kind === 'project') return task.project_id === writeScope.projectId
  return !!task.project_id && memberships.has(task.project_id)
}

export interface CapturePrefs {
  autoClassify: boolean
  defaultMinutes: number | null
  defaultUrgent: boolean
}

const defaults: CapturePrefs = { autoClassify: true, defaultMinutes: 10, defaultUrgent: false }
const prefsKey = (user: string) => 'ot.meteorCapture.' + user
const candidatePrefKey = (user: string) => 'ot.meteorCapture.candidates.' + user
const validOffset = (n: number | null) => n === null || (Number.isInteger(n) && n >= 0 && n <= MAX_DEFAULT_OFFSET)

export function capturePrefs(user: string): CapturePrefs {
  return readJSON(prefsKey(user), defaults, (v) => {
    if (!v || typeof v !== 'object') return null
    const { autoClassify, defaultMinutes, defaultUrgent } = v as CapturePrefs
    if (typeof autoClassify !== 'boolean' || typeof defaultUrgent !== 'boolean' || !validOffset(defaultMinutes)) return null
    return { autoClassify, defaultMinutes, defaultUrgent }
  })
}

export function saveCapturePrefs(user: string, prefs: CapturePrefs): void {
  if (validOffset(prefs.defaultMinutes)) writeJSON(prefsKey(user), prefs)
}

/** Device preference for attaching up to 5 sanitized local candidates when AI capture is enabled. */
export function shareCandidatesPref(user: string): boolean {
  return readJSON(candidatePrefKey(user), true, v => typeof v === 'boolean' ? v : null)
}

export function saveShareCandidatesPref(user: string, enabled: boolean): void {
  writeJSON(candidatePrefKey(user), enabled)
}

/** Old drafts predate viewer-zone support and use Shanghai civil time. */
export function captureDue(value: string, zone = CAPTURE_ZONE): Due | null {
  if (!value) return null
  if (!/^\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d)?$/.test(value)) return null
  const [date, time] = value.split('T')
  if (addDaysISO(date, 0) !== date) return null
  if (!time) return { date }
  if (!zone || !isKnownZone(zone)) return null
  return { date, time, tz: zone }
}

export interface ResolvedCaptureReminder {
  at: string | null
  ms: number | null
  absolute: boolean
}

/** Resolve the concrete wall-clock date/time and epoch instant for a capture draft's reminder. */
export function resolveCaptureReminder(t: CaptureTask): ResolvedCaptureReminder {
  const zone = t.zone || CAPTURE_ZONE
  if (typeof t.reminderAt === 'string' && t.reminderAt.trim()) {
    const ms = parseAbsoluteReminderAt(t.reminderAt.trim(), zone)
    return { at: t.reminderAt.trim(), ms, absolute: true }
  }
  if (t.reminderMinutes !== null && validOffset(t.reminderMinutes)) {
    const due = captureDue(t.due, zone)
    const ms = relativeFireAt(due, -t.reminderMinutes)
    if (ms !== null) {
      const local = instantToLocalDue(ms, due?.tz ?? zone)
      return { at: `${local.date}T${local.time ?? '09:00'}`, ms, absolute: false }
    }
  }
  return { at: null, ms: null, absolute: false }
}

export function captureError(t: CaptureTask, writeScope?: CaptureWriteScope): string {
  if (t.needsAnswer) return '请先回答这条安排的问题。'
  if (t.durationMinutes !== undefined && (!Number.isInteger(t.durationMinutes) || t.durationMinutes < 1 || t.durationMinutes > 10080)) return '请检查预计时长。'
  if (!t.title.trim()) return '请填写事项名称。'
  if (writeScope?.kind === 'collab' && (!t.projectId || !t.shared)) return '协作入口仅操作共享协作项目，请先为事项选择一个可编辑的共享项目。'
  if (writeScope?.kind === 'project' && t.projectId !== writeScope.projectId) return '当前项目界面仅可向本项目添加事项。'
  if (t.due && !captureDue(t.due, t.zone)) return '请检查日期、时间和时区。'
  if (t.recurrence?.trim()) {
    if (!t.due) return '设置重复规则前请先选择首次发生日期。'
    if (!parseRule(t.recurrence.trim()).ok) return '请检查重复周期规则。'
  }
  if (t.deadline && (t.deadline.length !== 10 || !captureDue(t.deadline))) return '请检查截止日期。'
  if (t.assigneeId && !t.projectId) return '请先选择共享项目。'
  if (t.locationState === 'pending' && t.locationQuery?.trim()) return '请先确认或关闭识别到的地点后再保存。'
  if (t.project.trim().length > 48) return '分类名称最多 48 个字符。'
  if (typeof t.reminderAt === 'string' && t.reminderAt.trim()) {
    if (parseAbsoluteReminderAt(t.reminderAt.trim(), t.zone || CAPTURE_ZONE) === null) return '请检查提醒日期和时间。'
    return ''
  }
  if (!validOffset(t.reminderMinutes)) return '提醒需提前 0 至 525600 个整分钟。'
  if (t.reminderMinutes !== null && !t.due) return '请选择日期，或取消提醒。'
  return ''
}

export class DestinationChanged extends Error {}
export class TargetChanged extends Error {}

/** Recheck the visible destination immediately before the batch. Archived,
 * transferred or newly shared projects require another explicit review. */
async function verifyDestinations(tasks: readonly CaptureTask[], expectedScope?: string, writeScope?: CaptureWriteScope) {
  if (!expectedScope && !writeScope && !tasks.some(t => t.projectId || t.assigneeId)) return
  const state = await readWorkspaceState()
  const me = await currentUserId()
  if (expectedScope && JSON.stringify([me, state.current, !!state.all]) !== expectedScope) throw new DestinationChanged()
  if (writeScope?.kind === 'project' && tasks.some(t => t.projectId !== writeScope.projectId)) throw new DestinationChanged()
  if (writeScope?.kind === 'collab' && tasks.some(t => !t.projectId || !t.shared)) throw new DestinationChanged()
  if (!tasks.some(t => t.projectId)) return
  const projects = projectsIn(state, await db.projects.toArray())
  const memberships = await membershipMap()
  for (const task of tasks) {
    const id = task.projectId
    if (!id) continue
    if (!projects.some(p => p.id === id && !p.archived && !p.deleted_at && !isReusable(p)) ||
      !!task.shared !== memberships.has(id) || !canEditTask({ project_id: id }, memberships) ||
      (task.assigneeId && !assignableIn(id, memberships, me).has(task.assigneeId))) throw new DestinationChanged()
  }
}

function sameDueValue(a: Due | null | undefined, b: Due | null | undefined): boolean {
  return (a?.date ?? null) === (b?.date ?? null) && (a?.time ?? null) === (b?.time ?? null) && (a?.tz ?? null) === (b?.tz ?? null)
}

/** Plan label creation before applying one undoable, offline-capable batch. */
export async function saveCapture(tasks: readonly CaptureTask[], expectedScope?: string) {
  const plan: ReviewedDraft[] = tasks.map((task, idx) => ({
    id: 'raw-' + idx, task, relation: 'new', action: 'create', candidates: [], reason: '', diffs: [], noteMode: 'append',
  }))
  const res = await applyCapturePlan(plan, expectedScope)
  return { ids: res.ids, label: res.label, undoId: res.undoId }
}

export interface CapturePlanResult {
  ids: string[]
  created: number
  updated: number
  cascaded: number
  remaining: ReviewedDraft[]
  label: string
  undoId: string | null
}

type IndexedDraft = { idx: number; item: ReviewedDraft }
type LabelResolver = (task: CaptureTask) => string[]

async function planCaptureCreates(
  readyCreates: readonly IndexedDraft[],
  readyUpdates: readonly IndexedDraft[],
  byId: ReadonlyMap<string, Task>,
  memberships: Map<string, Membership>,
  labelIds: LabelResolver,
  now: number,
  deviceId: string,
  me: string | null,
  refToTaskId?: ReadonlyMap<string, string>,
): Promise<{ createdIds: string[]; createChanges: ProposedChange[]; createdUrgents: Array<{ id: string; fireAt: number }> }> {
  if (!readyCreates.length) return { createdIds: [], createChanges: [], createdUrgents: [] }
  const inputs: NewTaskInput[] = readyCreates.map(({ item }) => {
    const t = item.task
    const due = captureDue(t.due, t.zone)
    const isRecurring = !!t.recurrence?.trim() && parseRule(t.recurrence.trim()).ok
    const hasAbsolute = typeof t.reminderAt === 'string' && !!t.reminderAt.trim()
    let reminders: NewTaskInput['reminders'] = []
    if (isRecurring) {
      // Repeating tasks MUST store relative offset reminders so notifications/alarms
      // automatically carry forward to every future occurrence rather than firing once.
      if (t.reminderMinutes !== null && validOffset(t.reminderMinutes)) {
        reminders = [{ kind: 'offset', minutes: -t.reminderMinutes || 0 }]
      } else if (hasAbsolute && due) {
        const dueMs = relativeFireAt(due, 0)
        const absMs = parseAbsoluteReminderAt(t.reminderAt!.trim(), t.zone || CAPTURE_ZONE)
        const lead = dueMs !== null && absMs !== null ? Math.max(0, Math.min(MAX_DEFAULT_OFFSET, Math.round((dueMs - absMs) / 60_000))) : 0
        reminders = [{ kind: 'offset', minutes: -lead || 0 }]
      }
    } else if (!hasAbsolute && t.reminderMinutes !== null) {
      reminders = [{ kind: 'offset', minutes: -t.reminderMinutes || 0 }]
    }
    return {
      title: t.title.trim(), description: t.notes.trim(), due,
      deadline: t.deadline || null, estimate_minutes: t.durationMinutes ?? null,
      ...(isRecurring ? { recurrence: t.recurrence!.trim() } : {}),
      project_id: t.projectId || null, assignee_id: t.assigneeId || null,
      labels: labelIds(t),
      reminders,
    }
  })
  const planned = await planNewTasks(inputs, await preferredPlacement())
  const batchIdxToId = new Map<number, string>()
  readyCreates.forEach(({ idx }, pos) => batchIdxToId.set(idx, planned.ids[pos]))
  readyUpdates.forEach(({ idx, item }) => { if (item.matchedTaskId) batchIdxToId.set(idx, item.matchedTaskId) })

  const urgentByTask = new Set(planned.ids.filter((_, pos) => {
    const t = readyCreates[pos].item.task
    return t.urgent && (t.reminderMinutes !== null || !!(t.reminderAt && t.reminderAt.trim()))
  }))
  const localOnlyByTask = new Set(planned.ids.filter((_, pos) => readyCreates[pos].item.task.reminderScope === 'device'))
  const newTaskMap = new Map<string, Task>(byId)
  readyCreates.forEach(({ item }, pos) => {
    const id = planned.ids[pos]
    newTaskMap.set(id, {
      id, title: item.task.title, description: item.task.notes, project_id: item.task.projectId ?? null,
      parent_id: null, priority: 4, due: captureDue(item.task.due, item.task.zone), labels: [],
      position: 0, created_at: now, completed_at: null, deleted_at: null, estimate_minutes: item.task.durationMinutes ?? null,
      recurrence: item.task.recurrence?.trim() || null, series_id: null, assignee_id: item.task.assigneeId ?? null, section_id: null,
      ical_extra: null, blocked_by: [], schedule_link: '', waiting_for: item.task.waitingFor ?? '', _clock: {},
    } as Task)
  })

  const resolveRef = (ref: string, selfScope: string): string | undefined => {
    const targetId = ref.startsWith('batch:') ? batchIdxToId.get(Number(ref.slice(6))) : refToTaskId?.get(ref)
    if (!targetId) return undefined
    const target = newTaskMap.get(targetId)
    return target && !target.deleted_at && scopeOf(target.project_id, memberships) === selfScope ? targetId : undefined
  }

  const createChanges: ProposedChange[] = []
  const createdUrgents: Array<{ id: string; fireAt: number }> = []
  for (const c of planned.changes) {
    if (c.entity === 'reminder') {
      const tid = String(c.patch.task_id)
      if (urgentByTask.has(tid)) {
        c.patch.urgent = true
        if (typeof c.patch.fire_at === 'number') createdUrgents.push({ id: c.entityId, fireAt: c.patch.fire_at })
      }
      if (localOnlyByTask.has(tid) && deviceId) c.patch.only_device = deviceId
    }
    if (c.entity === 'task') {
      const pos = planned.ids.indexOf(c.entityId)
      if (pos >= 0) {
        const item = readyCreates[pos].item
        const t = item.task
        const selfScope = scopeOf(t.projectId ?? null, memberships)
        if (t.waitingFor?.trim()) c.patch.waiting_for = t.waitingFor.trim().slice(0, 80)
        if (!t.due) c.patch.wait_group = t.waitGroup?.trim() || DEFAULT_WAIT_GROUP
        else if (t.waitGroup?.trim()) c.patch.wait_group = t.waitGroup.trim()
        if (t.locationState === 'confirmed' && t.resolvedLocation) {
          const loc = makeLocation(t.resolvedLocation)
          if (loc) c.patch.location = loc
        }
        if (t.shared && t.collabUrgentPush && me) c.patch.urgent_push = createUrgentPush(me, now)

        const link: ScheduleLink = {}
        if (t.fixedDate) link.fixed = true
        if (t.relative) {
          const anchorId = resolveRef(t.relative.targetRef, selfScope)
          if (anchorId && anchorId !== c.entityId && !wouldAnchorCycle(c.entityId, anchorId, newTaskMap)) {
            link.anchor = anchorId; link.offset = t.relative.offsetDays
            if (t.relative.workdays) link.workdays = true
          }
        }
        const relIds = new Set<string>()
        for (const rid of t.relatedTaskIds ?? []) {
          const target = newTaskMap.get(rid)
          if (target && !target.deleted_at && rid !== c.entityId && scopeOf(target.project_id, memberships) === selfScope) relIds.add(rid)
        }
        if (item.action === 'related' && item.matchedTaskId && item.matchedTaskId !== c.entityId) {
          const target = newTaskMap.get(item.matchedTaskId)
          if (target && !target.deleted_at && scopeOf(target.project_id, memberships) === selfScope) relIds.add(item.matchedTaskId)
        }
        if ((link.fixed || t.waitingFor?.trim()) && !link.anchor && !relIds.size) {
          const milestonePos = readyCreates.findIndex((x, p) => p !== pos && x.item.task.due && !x.item.task.fixedDate)
          if (milestonePos >= 0 && scopeOf(readyCreates[milestonePos].item.task.projectId ?? null, memberships) === selfScope) {
            relIds.add(planned.ids[milestonePos])
          }
        }
        if (relIds.size) link.related = [...relIds]
        const serializedLink = serializeScheduleLink(link, c.entityId)
        if (serializedLink) { c.patch.schedule_link = serializedLink; newTaskMap.get(c.entityId)!.schedule_link = serializedLink }

        if (t.blockedByRefs?.length) {
          const validBlockers: string[] = []
          for (const ref of t.blockedByRefs) {
            const bid = resolveRef(ref, selfScope)
            if (bid && bid !== c.entityId && !validBlockers.includes(bid) && validBlockers.length < MAX_BLOCKED_BY && !reaches(bid, c.entityId, newTaskMap)) {
              validBlockers.push(bid)
            }
          }
          if (validBlockers.length) { c.patch.blocked_by = validBlockers; newTaskMap.get(c.entityId)!.blocked_by = validBlockers }
        }
      }
    }
    createChanges.push({ ...c, create: true })
  }

  // Append explicit absolute reminders edited/enabled in capture review for non-repeating tasks.
  readyCreates.forEach(({ item }, pos) => {
    const t = item.task
    if (t.recurrence?.trim()) return
    if (!t.reminderAt?.trim()) return
    const fireAt = parseAbsoluteReminderAt(t.reminderAt.trim(), t.zone || CAPTURE_ZONE)
    if (fireAt === null) return
    const remId = uuid()
    const taskId = planned.ids[pos]
    createChanges.push({
      entity: 'reminder',
      entityId: remId,
      create: true,
      patch: {
        task_id: taskId,
        kind: 'absolute',
        offset_minutes: null,
        fire_at: fireAt,
        delivered_at: null,
        dismissed_at: null,
        created_at: now,
        deleted_at: null,
        ...(t.urgent ? { urgent: true } : {}),
        ...(t.reminderScope === 'device' && deviceId ? { only_device: deviceId } : {}),
      },
    })
    if (t.urgent) createdUrgents.push({ id: remId, fireAt })
  })

  return { createdIds: planned.ids, createChanges, createdUrgents }
}

async function planCaptureUpdates(
  readyUpdates: readonly IndexedDraft[],
  byId: ReadonlyMap<string, Task>,
  memberships: Map<string, Membership>,
  labelIds: LabelResolver,
  now: number,
  deviceId: string,
  me: string | null,
  writeScope?: CaptureWriteScope,
): Promise<{ updateChanges: ProposedChange[]; cascaded: number; updatedUrgents: Array<{ id: string; fireAt: number }> }> {
  const updateChanges: ProposedChange[] = []
  const updatedUrgents: Array<{ id: string; fireAt: number }> = []
  let cascaded = 0
  const touchedTaskIds = new Set<string>()

  for (const { item } of readyUpdates) {
    const live = byId.get(item.matchedTaskId!)
    const snap = item.matchedSnapshot
    if (!live || live.deleted_at || live.completed_at || !isTaskWritableInScope(live, memberships, writeScope)) throw new TargetChanged()
    if (snap && (live.title !== snap.title || live.description !== snap.description || !sameDueValue(live.due, snap.due))) throw new TargetChanged()

    const t = item.task
    const patch: Record<string, unknown> = {}
    const nextDue = captureDue(t.due, t.zone)
    if (nextDue && !sameDueValue(live.due, nextDue)) {
      if (live.recurrence && !live.series_id && await seriesDateRefusal(live.id, nextDue)) throw new TargetChanged()
      patch.due = nextDue
    }
    if (t.durationMinutes && t.durationMinutes !== live.estimate_minutes) patch.estimate_minutes = t.durationMinutes
    if (t.deadline && t.deadline !== (live.deadline ?? '')) patch.deadline = t.deadline
    if (t.notes.trim() !== live.description.trim()) patch.description = t.notes.trim()
    if (t.waitingFor !== undefined && t.waitingFor !== (live.waiting_for ?? '')) patch.waiting_for = t.waitingFor.trim().slice(0, 80)
    if (t.locationState === 'confirmed' && t.resolvedLocation) {
      const loc = makeLocation(t.resolvedLocation)
      if (loc) patch.location = loc
    }
    if (t.project.trim()) {
      const merged = [...new Set([...live.labels, ...labelIds(t)])]
      if (merged.length !== live.labels.length) patch.labels = merged
    }
    if (t.fixedDate && !readScheduleLink(live).fixed) {
      patch.schedule_link = serializeScheduleLink({ ...readScheduleLink(live), fixed: true }, live.id)
    }
    if (live.project_id && memberships.has(live.project_id) && t.collabUrgentPush !== undefined && me) {
      const hadPush = !!readUrgentPush(live)
      if (t.collabUrgentPush && !hadPush) patch.urgent_push = createUrgentPush(me, now)
      else if (!t.collabUrgentPush && hadPush) patch.urgent_push = ''
    }
    if (Object.keys(patch).length) {
      updateChanges.push({ entity: 'task', entityId: live.id, patch })
      touchedTaskIds.add(live.id)
    }
    if (t.reminderAt?.trim()) {
      const fireAt = parseAbsoluteReminderAt(t.reminderAt.trim(), t.zone || CAPTURE_ZONE)
      if (fireAt !== null) {
        const remId = uuid()
        updateChanges.push({
          entity: 'reminder',
          entityId: remId,
          create: true,
          patch: {
            task_id: live.id,
            kind: 'absolute',
            offset_minutes: null,
            fire_at: fireAt,
            delivered_at: null,
            dismissed_at: null,
            created_at: now,
            deleted_at: null,
            ...(t.urgent ? { urgent: true } : {}),
            ...(t.reminderScope === 'device' && deviceId ? { only_device: deviceId } : {}),
          },
        })
        if (t.urgent) updatedUrgents.push({ id: remId, fireAt })
      }
    }

    if (item.reschedulePreview) {
      for (const row of item.reschedulePreview.rows) {
        if (row.taskId === live.id || touchedTaskIds.has(row.taskId)) continue
        const dep = byId.get(row.taskId)
        if (row.kind === 'move' && row.included && row.newDate) {
          if (!dep || dep.deleted_at || dep.completed_at || !isTaskWritableInScope(dep, memberships, writeScope) || !sameDueValue(dep.due, row.storedDue)) continue
          const effDate = effectiveRescheduleDate(row)
          if (!effDate) continue
          const depDue = dueFromView(dep.due, { date: effDate, ...(row.oldTime ? { time: row.oldTime } : {}) }, item.reschedulePreview.zone)
          if (dep.recurrence && !dep.series_id && await seriesDateRefusal(dep.id, depDue)) continue
          updateChanges.push({ entity: 'task', entityId: dep.id, patch: { due: depDue } })
          touchedTaskIds.add(dep.id); cascaded++
        } else if (row.kind === 'waiting' && row.clearWaiting) {
          if (!dep || dep.deleted_at || dep.completed_at || !isTaskWritableInScope(dep, memberships, writeScope)) continue
          if ((dep.waiting_for ?? '') !== row.storedWaiting || !dep.waiting_for) continue
          updateChanges.push({ entity: 'task', entityId: dep.id, patch: { waiting_for: '' } })
          touchedTaskIds.add(dep.id); cascaded++
        }
      }
    }
  }
  return { updateChanges, cascaded, updatedUrgents }
}

/**
 * Commit all ready reviewed items (creates, related creates, existing-task updates
 * and optional cascaded reschedules) in ONE undoable batch while keeping unresolved
 * items in the draft for follow-up. Re-checks permissions and live targets before writing.
 */
export async function applyCapturePlan(
  items: readonly ReviewedDraft[],
  expectedScope?: string,
  refToTaskId?: ReadonlyMap<string, string>,
  writeScope?: CaptureWriteScope,
): Promise<CapturePlanResult> {
  const readyCreates: IndexedDraft[] = []
  const readyUpdates: IndexedDraft[] = []
  const remaining: ReviewedDraft[] = []

  items.forEach((item, idx) => {
    if (item.action === 'resolve') { remaining.push(item); return }
    if (item.action === 'skip') return
    if (item.action === 'update' && item.matchedTaskId) readyUpdates.push({ idx, item })
    else readyCreates.push({ idx, item })
  })

  if (!readyCreates.length && !readyUpdates.length) {
    return { ids: [], created: 0, updated: 0, cascaded: 0, remaining, label: '没有需要保存的改动', undoId: null }
  }
  const createTasks = readyCreates.map(x => x.item.task)
  const updateTasks = readyUpdates.map(x => x.item.task)
  if (createTasks.some(t => captureError(t, writeScope)) || updateTasks.some(t => captureError(t))) {
    throw new Error('请先检查每条事项。')
  }
  const allTasksForCheck = [...createTasks, ...updateTasks]
  await verifyDestinations(createTasks, expectedScope, writeScope)

  const state = await readWorkspaceState()
  const memberships = await membershipMap()
  const byId = new Map<string, Task>((await db.tasks.toArray()).map(t => [t.id, t]))

  const labels: ProposedChange[] = []
  const partition = new Partition(state.defaultId, state.list.map(w => w.id),
    allTasksForCheck.some(t => t.projectId) ? await db.projects.toArray() : [])
  const keyFor = (id: string, name: string) => JSON.stringify([id, labelKey(name)])
  const cache = new Map<string, string>()
  if (allTasksForCheck.some(t => t.project)) {
    for (const label of await db.labels.toArray()) {
      if (!label.deleted_at) cache.set(keyFor(partition.own(label.workspace_id), label.name), label.id)
    }
  }
  const now = Date.now()
  const labelIds: LabelResolver = (task) => {
    const name = task.project.trim()
    if (!name) return []
    const space = task.projectId ? partition.project(task.projectId) : state.current
    const key = keyFor(space, name)
    let id = cache.get(key)
    if (!id) {
      id = uuid()
      const workspaceId = workspaceIdFor(space, state.list)
      const color = LABEL_PALETTE[labels.length % LABEL_PALETTE.length]
      labels.push({
        entity: 'label', entityId: id, create: true,
        patch: { name, color, created_at: now, position: now + labels.length, deleted_at: null, ...(workspaceId ? { workspace_id: workspaceId } : {}) },
      })
    }
    cache.set(key, id)
    return [id]
  }

  const deviceId = await getDeviceId()
  const me = await currentUserId()
  const { createdIds, createChanges, createdUrgents } = await planCaptureCreates(readyCreates, readyUpdates, byId, memberships, labelIds, now, deviceId, me, refToTaskId)
  const { updateChanges, cascaded, updatedUrgents } = await planCaptureUpdates(readyUpdates, byId, memberships, labelIds, now, deviceId, me, writeScope)
  const allChanges: ProposedChange[] = [...labels, ...createChanges, ...updateChanges]
  if (!allChanges.length) {
    return { ids: createdIds, created: 0, updated: 0, cascaded: 0, remaining, label: '事项无变动', undoId: null }
  }

  const parts: string[] = []
  if (readyCreates.length) parts.push('添加 ' + readyCreates.length + ' 条')
  if (readyUpdates.length) parts.push('更新 ' + readyUpdates.length + ' 条')
  if (cascaded) parts.push('联动调整 ' + cascaded + ' 条')
  const label = '已' + parts.join('，') + '事项'

  const entry = await applyBatch(allChanges, { source: 'bulk', label, remindersReviewed: readyUpdates.length === 0 })
  const allUrgents = [...createdUrgents, ...updatedUrgents]
  if (me && allUrgents.length) markUrgentSeen(me, allUrgents)
  const hasLocalOnlyUrgent = allTasksForCheck.some(t => t.urgent && t.reminderScope === 'device' && (t.reminderMinutes !== null || !!t.reminderAt?.trim()))
  if (me && hasLocalOnlyUrgent && supportsUrgentAlarms(detectDevicePlatform())) {
    await setDeviceAcceptUrgent(me, true).catch(() => undefined)
  }
  return { ids: createdIds, created: readyCreates.length, updated: readyUpdates.length, cascaded, remaining, label, undoId: entry?.id ?? null }
}
