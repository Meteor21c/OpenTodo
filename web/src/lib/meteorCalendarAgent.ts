// Calendar selection state, grouped-by-day summary, local + AI Calendar Management
// Agent planner, structured workflow preview/executor, and single-step short-window
// rollback that automatically invalidates upon any subsequent outbox mutation.
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { ApiError, request } from './api'
import { PREFIX } from './crypto'
import { addDaysISO, dueFromView, localDueOf, logicalToday, viewerZone, viewedTask } from './dates'
import { db } from './db'
import { encryptionSnapshot } from './e2ee'
import { uuid } from './ids'
import { labelKey, LABEL_PALETTE } from './labels'
import { locationLabel, shownLocation } from './locations'
import { captureDue } from './meteorCapture'
import { extractLocalLocation, toServerLocationContext, type InferredLocationContext } from './meteorLocations'
import { DEFAULT_WAIT_GROUP, isBuiltinWaitGroup } from './meteorWaitlist'
import { resettable } from './moduleState'
import { mutateMany, updateTask, type Change } from './ops'
import { canEditTask, membershipMap } from './sharing'
import { createStore } from './store'
import type { Due, Label, Membership, Place, Project, Task } from './types'
import { Partition, readWorkspaceState, workspaceIdFor } from './workspaces'
import { parseCapture, type CaptureTask } from '../meteor/parse'

export type CalendarBoxMode = 'day' | 'task'

export interface CalendarSelectionState {
  /** Whole-day selected ISO dates (YYYY-MM-DD), sorted ascending. */
  selectedDays: string[]
  /** Explicitly selected task IDs (for partial-day or cross-day item selection). */
  selectedTaskIds: string[]
  /** Whether pointer marquee on desktop selects whole days or task chips. */
  boxMode: CalendarBoxMode
  /** Mobile / click-to-toggle multi-select mode. */
  multiSelectMode: boolean
  /** Currently visible calendar window for zero-selection weekly/monthly Q&A. */
  visibleFrom: string
  visibleTo: string
}

const INITIAL_SELECTION: CalendarSelectionState = {
  selectedDays: [],
  selectedTaskIds: [],
  boxMode: 'day',
  multiSelectMode: false,
  visibleFrom: '',
  visibleTo: '',
}

export const meteorCalendarSelection = createStore<CalendarSelectionState>(
  'meteorCalendarSelection',
  INITIAL_SELECTION,
)
resettable('meteorCalendarSelection', () => { meteorCalendarSelection.set(INITIAL_SELECTION) })

export function clearCalendarSelection(): void {
  const cur = meteorCalendarSelection.get()
  meteorCalendarSelection.set({
    ...cur,
    selectedDays: [],
    selectedTaskIds: [],
  })
}

export function setCalendarVisibleRange(from: string, to: string): void {
  const cur = meteorCalendarSelection.get()
  if (cur.visibleFrom === from && cur.visibleTo === to) return
  meteorCalendarSelection.set({ ...cur, visibleFrom: from, visibleTo: to })
}

export function toggleWholeDaySelection(day: string, additive: boolean, rangeAnchor?: string | null): void {
  const cur = meteorCalendarSelection.get()
  const set = new Set(cur.selectedDays)
  if (rangeAnchor && /^\d{4}-\d\d-\d\d$/.test(rangeAnchor) && rangeAnchor !== day) {
    const [start, end] = rangeAnchor < day ? [rangeAnchor, day] : [day, rangeAnchor]
    if (!additive) set.clear()
    let d = start
    for (let guard = 0; guard < 120 && d <= end; guard++) {
      set.add(d)
      d = addDaysISO(d, 1)
    }
    meteorCalendarSelection.set({ ...cur, selectedDays: [...set].sort() })
    return
  }
  if (!additive && !cur.multiSelectMode) {
    const isSoleDay = cur.selectedDays.length === 1 && cur.selectedDays[0] === day && cur.selectedTaskIds.length === 0
    meteorCalendarSelection.set({
      ...cur,
      selectedDays: isSoleDay ? [] : [day],
      selectedTaskIds: [],
    })
    return
  }
  if (set.has(day)) set.delete(day)
  else set.add(day)
  meteorCalendarSelection.set({ ...cur, selectedDays: [...set].sort() })
}

export function toggleCalendarTaskSelection(
  taskId: string,
  taskDay: string | undefined,
  dayTaskIds: readonly string[],
  additive: boolean,
): void {
  const cur = meteorCalendarSelection.get()
  if (!additive && !cur.multiSelectMode) {
    const isSole = cur.selectedDays.length === 0 && cur.selectedTaskIds.length === 1 && cur.selectedTaskIds[0] === taskId
    meteorCalendarSelection.set({
      ...cur,
      selectedDays: [],
      selectedTaskIds: isSole ? [] : [taskId],
    })
    return
  }
  const daySet = new Set(cur.selectedDays)
  const taskSet = new Set(cur.selectedTaskIds)
  // If the containing day was whole-selected, split it into partial selection of the remaining tasks.
  if (taskDay && daySet.has(taskDay)) {
    daySet.delete(taskDay)
    for (const id of dayTaskIds) {
      if (id !== taskId) taskSet.add(id)
    }
    taskSet.delete(taskId)
  } else if (taskSet.has(taskId)) {
    taskSet.delete(taskId)
  } else {
    taskSet.add(taskId)
  }
  meteorCalendarSelection.set({
    ...cur,
    selectedDays: [...daySet].sort(),
    selectedTaskIds: [...taskSet],
  })
}

export function applyMarqueeSelection(
  mode: CalendarBoxMode,
  hitDays: readonly string[],
  hitTaskIds: readonly string[],
  additive: boolean,
): void {
  const cur = meteorCalendarSelection.get()
  if (mode === 'day') {
    const nextDays = additive ? [...new Set([...cur.selectedDays, ...hitDays])] : [...new Set(hitDays)]
    meteorCalendarSelection.set({
      ...cur,
      selectedDays: nextDays.sort(),
      ...(additive ? {} : { selectedTaskIds: [] }),
    })
  } else {
    const nextTasks = additive ? [...new Set([...cur.selectedTaskIds, ...hitTaskIds])] : [...new Set(hitTaskIds)]
    meteorCalendarSelection.set({
      ...cur,
      ...(additive ? {} : { selectedDays: [] }),
      selectedTaskIds: nextTasks,
    })
  }
}

export interface GroupedDaySelection {
  date: string
  wholeDay: boolean
  tasks: Task[]
}

export interface ResolvedCalendarSelection {
  groups: GroupedDaySelection[]
  allSelectedTasks: Task[]
  totalDays: number
  totalTasks: number
}

function plain(v: unknown): string {
  return typeof v === 'string' && !v.startsWith(PREFIX) ? v.trim() : ''
}

export function buildGroupedCalendarSelection(
  sel: CalendarSelectionState,
  tasks: readonly Task[],
  zone = viewerZone(),
): ResolvedCalendarSelection {
  const wholeDays = new Set(sel.selectedDays)
  const explicitIds = new Set(sel.selectedTaskIds)
  const byDay = new Map<string, Task[]>()
  const pickedTasks: Task[] = []
  const seenIds = new Set<string>()

  for (const d of sel.selectedDays) byDay.set(d, [])

  for (const raw of tasks) {
    if (raw.deleted_at || raw.skipped || raw.completed_at) continue
    const viewed = viewedTask(raw, zone)
    const d = viewed.due?.date ?? ''
    const included = (d && wholeDays.has(d)) || explicitIds.has(raw.id)
    if (!included || seenIds.has(raw.id)) continue
    seenIds.add(raw.id)
    pickedTasks.push(raw)
    const key = d || '未排期'
    const arr = byDay.get(key)
    if (arr) arr.push(raw)
    else byDay.set(key, [raw])
  }

  const groups: GroupedDaySelection[] = [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, dayTasks]) => ({
      date,
      wholeDay: wholeDays.has(date),
      tasks: dayTasks,
    }))

  return {
    groups,
    allSelectedTasks: pickedTasks,
    totalDays: groups.filter((g) => /^\d{4}-\d\d-\d\d$/.test(g.date)).length,
    totalTasks: pickedTasks.length,
  }
}

// ---- Calendar Agent operations, workflow preview & execution ----

export type AgentOpKind =
  | 'set_project'
  | 'add_labels'
  | 'set_labels'
  | 'reschedule'
  | 'shift_days'
  | 'move_waitlist'
  | 'delete'

export interface CalendarAgentOp {
  kind: AgentOpKind
  targetRefs: string[]
  project?: string
  clearProject?: boolean
  labels?: string[]
  due?: string
  shiftDays?: number
  waitGroup?: string
}

export interface WorkflowPreviewItem {
  taskId: string
  title: string
  beforeText: string
  afterText: string
  recurring: boolean
  included: boolean
}

export interface CalendarWorkflowPreview {
  summary: string
  operations: CalendarAgentOp[]
  refToTaskId: Map<string, string>
  items: WorkflowPreviewItem[]
  sharedProjectWarning?: string
  skippedReadOnlyCount: number
}

export type CalendarAgentOutcome =
  | { mode: 'answer'; reply: string; source: 'ai' | 'local' }
  | { mode: 'clarify'; question: string; suggestedDays: string[]; draftTitle: string; rawInput: string; source: 'ai' | 'local' }
  | { mode: 'workflow'; workflow: CalendarWorkflowPreview; source: 'ai' | 'local' }
  | { mode: 'create'; drafts: CaptureTask[]; source: 'ai' | 'local' }

function dueDisplay(task: Task, zone: string): string {
  const loc = localDueOf(task.due, zone)
  if (!loc) return '待安排'
  return loc.time ? `${loc.date} ${loc.time}` : loc.date
}

export function buildWorkflowPreview(
  operations: readonly CalendarAgentOp[],
  refToTaskId: ReadonlyMap<string, string>,
  tasksById: ReadonlyMap<string, Task>,
  projects: readonly Project[],
  labels: readonly Label[],
  memberships: Map<string, Membership>,
  zone: string,
): CalendarWorkflowPreview | null {
  const labelMap = new Map(labels.map((l) => [l.id, l.name]))
  const projById = new Map(projects.map((p) => [p.id, p]))
  const projByName = new Map(
    projects
      .filter((p) => !p.archived && !p.deleted_at && canEditTask({ project_id: p.id }, memberships))
      .map((p) => [p.name.toLowerCase(), p]),
  )

  const itemMap = new Map<string, WorkflowPreviewItem>()
  const summaries: string[] = []
  let skippedReadOnlyCount = 0
  let sharedProjectWarning: string | undefined

  for (const op of operations) {
    const editableTasks: Task[] = []
    for (const ref of op.targetRefs) {
      const tid = refToTaskId.get(ref)
      const task = tid ? tasksById.get(tid) : undefined
      if (!task || task.deleted_at) continue
      if (!canEditTask(task, memberships)) {
        skippedReadOnlyCount++
        continue
      }
      editableTasks.push(task)
    }
    if (!editableTasks.length) continue

    if (op.kind === 'set_project') {
      const targetProj = op.clearProject || !op.project ? undefined : projByName.get(op.project.toLowerCase())
      if (!op.clearProject && !targetProj) continue
      if (targetProj && memberships.has(targetProj.id)) sharedProjectWarning = targetProj.name
      summaries.push(targetProj ? `归入项目「${targetProj.name}」` : '移出当前项目')
      for (const t of editableTasks) {
        const curName = t.project_id ? projById.get(t.project_id)?.name ?? '原项目' : '未归入项目'
        const nextName = targetProj ? targetProj.name : '未归入项目'
        if (curName === nextName) continue
        itemMap.set(t.id, {
          taskId: t.id,
          title: plain(t.title),
          beforeText: curName,
          afterText: nextName,
          recurring: !!t.recurrence && !t.series_id,
          included: true,
        })
      }
    } else if (op.kind === 'add_labels' || op.kind === 'set_labels') {
      const targetLabels = (op.labels ?? []).map((s) => s.trim()).filter(Boolean)
      summaries.push(
        op.kind === 'add_labels'
          ? `添加分类标签「${targetLabels.join('、')}」`
          : targetLabels.length
            ? `统一设为标签「${targetLabels.join('、')}」`
            : '清空分类标签',
      )
      for (const t of editableTasks) {
        const curNames = t.labels.map((id) => labelMap.get(id)).filter((x): x is string => !!x)
        const nextNames = op.kind === 'add_labels' ? [...new Set([...curNames, ...targetLabels])] : targetLabels
        itemMap.set(t.id, {
          taskId: t.id,
          title: plain(t.title),
          beforeText: curNames.length ? curNames.join('、') : '无标签',
          afterText: nextNames.length ? nextNames.join('、') : '无标签',
          recurring: !!t.recurrence && !t.series_id,
          included: true,
        })
      }
    } else if (op.kind === 'reschedule' && op.due) {
      summaries.push(`统一改期至 ${op.due.replace('T', ' ')}`)
      for (const t of editableTasks) {
        const [d, tm] = op.due.split('T')
        const cur = localDueOf(t.due, zone)
        const nextText = tm ? `${d} ${tm}` : cur?.time ? `${d} ${cur.time}` : d
        itemMap.set(t.id, {
          taskId: t.id,
          title: plain(t.title),
          beforeText: dueDisplay(t, zone),
          afterText: nextText,
          recurring: !!t.recurrence && !t.series_id,
          included: true,
        })
      }
    } else if (op.kind === 'shift_days' && op.shiftDays) {
      const label = op.shiftDays > 0 ? `顺延 ${op.shiftDays} 天` : `提前 ${Math.abs(op.shiftDays)} 天`
      summaries.push(label)
      for (const t of editableTasks) {
        const cur = localDueOf(t.due, zone)
        const baseDate = cur?.date ?? logicalToday()
        const nextDate = addDaysISO(baseDate, op.shiftDays)
        itemMap.set(t.id, {
          taskId: t.id,
          title: plain(t.title),
          beforeText: dueDisplay(t, zone),
          afterText: cur?.time ? `${nextDate} ${cur.time}` : nextDate,
          recurring: !!t.recurrence && !t.series_id,
          included: true,
        })
      }
    } else if (op.kind === 'move_waitlist') {
      summaries.push('移回待安排')
      for (const t of editableTasks) {
        itemMap.set(t.id, {
          taskId: t.id,
          title: plain(t.title),
          beforeText: dueDisplay(t, zone),
          afterText: '待安排',
          recurring: !!t.recurrence && !t.series_id,
          included: true,
        })
      }
    } else if (op.kind === 'delete') {
      summaries.push('移入回收站')
      for (const t of editableTasks) {
        itemMap.set(t.id, {
          taskId: t.id,
          title: plain(t.title),
          beforeText: dueDisplay(t, zone),
          afterText: '删除（可从回收站撤回）',
          recurring: !!t.recurrence && !t.series_id,
          included: true,
        })
      }
    }
  }

  const items = [...itemMap.values()]
  if (!items.length) return null
  return {
    summary: [...new Set(summaries)].join(' · '),
    operations: [...operations],
    refToTaskId: new Map(refToTaskId),
    items,
    sharedProjectWarning,
    skippedReadOnlyCount,
  }
}

// ---- Single-step short-window rollback invalidated on any other outbox edit ----

interface TaskRollbackEntry {
  originalId: string
  createdCopyId?: string
  snapshot: Pick<Task, 'project_id' | 'section_id' | 'parent_id' | 'labels' | 'due' | 'start' | 'start_time' | 'recurrence' | 'wait_group' | 'deleted_at'>
}

export interface CalendarRollbackRecord {
  id: string
  summary: string
  count: number
  watermark: number
  expiresAt: number
  entries: TaskRollbackEntry[]
  createdLabelIds: string[]
}

const ROLLBACK_WINDOW_MS = 90_000
const rollbackStore = createStore<CalendarRollbackRecord | null>('meteorCalendarRollback', null)
resettable('meteorCalendarRollback', () => { rollbackStore.set(null) })

export function useActiveCalendarRollback(): CalendarRollbackRecord | null {
  const rec = rollbackStore.use()
  const latestLocal = useLiveQuery(async () => (await db.outbox.orderBy('local').last())?.local ?? 0, [], undefined)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!rec) return
    const ms = Math.max(200, rec.expiresAt - Date.now() + 50)
    const timer = window.setTimeout(() => setNow(Date.now()), ms)
    return () => window.clearTimeout(timer)
  }, [rec])

  useEffect(() => {
    if (!rec) return
    if (Date.now() > rec.expiresAt || (latestLocal !== undefined && latestLocal > rec.watermark)) {
      rollbackStore.set(null)
    }
  }, [rec, latestLocal, now])

  if (!rec) return null
  if (now > rec.expiresAt) return null
  if (latestLocal !== undefined && latestLocal > rec.watermark) return null
  return rec
}

export async function executeCalendarWorkflow(
  preview: CalendarWorkflowPreview,
  zone = viewerZone(),
): Promise<number> {
  const includedIds = new Set(preview.items.filter((i) => i.included).map((i) => i.taskId))
  if (!includedIds.size) return 0

  const state = await readWorkspaceState()
  const allProjects = await db.projects.toArray()
  const memberships = await membershipMap()
  const projByName = new Map(
    allProjects
      .filter((p) => !p.archived && !p.deleted_at && canEditTask({ project_id: p.id }, memberships))
      .map((p) => [p.name.toLowerCase(), p]),
  )
  const partition = new Partition(state.defaultId, state.list.map((w) => w.id), allProjects)
  const existingLabels = await db.labels.toArray()
  const labelCache = new Map<string, string>()
  const keyFor = (space: string, name: string) => JSON.stringify([space, labelKey(name)])
  for (const l of existingLabels) {
    if (!l.deleted_at) labelCache.set(keyFor(partition.own(l.workspace_id), l.name), l.id)
  }

  const createdLabelChanges: Change[] = []
  const createdLabelIds: string[] = []
  const now = Date.now()
  const resolveLabelId = (task: Task, rawName: string): string => {
    const space = task.project_id ? partition.project(task.project_id) : state.current
    const k = keyFor(space, rawName)
    const found = labelCache.get(k)
    if (found) return found
    const id = uuid()
    const workspaceId = workspaceIdFor(space, state.list)
    const color = LABEL_PALETTE[createdLabelIds.length % LABEL_PALETTE.length]
    createdLabelChanges.push({
      entity: 'label',
      entityId: id,
      patch: {
        name: rawName,
        color,
        created_at: now,
        position: now + createdLabelIds.length,
        deleted_at: null,
        ...(workspaceId ? { workspace_id: workspaceId } : {}),
      },
    })
    createdLabelIds.push(id)
    labelCache.set(k, id)
    return id
  }

  const snapshots = new Map<string, TaskRollbackEntry>()
  const currentIdOf = new Map<string, string>()
  const recordSnap = (t: Task) => {
    if (snapshots.has(t.id)) return
    snapshots.set(t.id, {
      originalId: t.id,
      snapshot: {
        project_id: t.project_id,
        section_id: t.section_id,
        parent_id: t.parent_id,
        labels: [...t.labels],
        due: t.due ? { ...t.due } : null,
        start: t.start ?? null,
        start_time: t.start_time ?? null,
        recurrence: t.recurrence ?? null,
        wait_group: t.wait_group,
        deleted_at: t.deleted_at,
      },
    })
    currentIdOf.set(t.id, t.id)
  }

  // Ensure any new labels exist first.
  for (const op of preview.operations) {
    if (op.kind !== 'add_labels' && op.kind !== 'set_labels') continue
    for (const ref of op.targetRefs) {
      const origId = preview.refToTaskId.get(ref)
      if (!origId || !includedIds.has(origId)) continue
      const live = await db.tasks.get(origId)
      if (!live || live.deleted_at || !canEditTask(live, memberships)) continue
      for (const name of op.labels ?? []) {
        if (name.trim()) resolveLabelId(live, name.trim())
      }
    }
  }
  if (createdLabelChanges.length) await mutateMany(createdLabelChanges)

  for (const op of preview.operations) {
    for (const ref of op.targetRefs) {
      const origId = preview.refToTaskId.get(ref)
      if (!origId || !includedIds.has(origId)) continue
      const activeId = currentIdOf.get(origId) ?? origId
      const live = await db.tasks.get(activeId)
      if (!live || live.deleted_at || !canEditTask(live, memberships)) continue
      if (!snapshots.has(origId)) recordSnap(live)

      if (op.kind === 'set_project') {
        const targetProj = op.clearProject || !op.project ? null : projByName.get(op.project.toLowerCase()) ?? null
        if (!op.clearProject && !targetProj) continue
        const nextProjId = targetProj ? targetProj.id : null
        if (live.project_id === nextProjId) continue
        const newId = await updateTask(live.id, { project_id: nextProjId })
        if (newId !== live.id) {
          currentIdOf.set(origId, newId)
          const snap = snapshots.get(origId)
          if (snap) snap.createdCopyId = newId
        }
      } else if (op.kind === 'add_labels' || op.kind === 'set_labels') {
        const ids = (op.labels ?? []).map((n) => n.trim()).filter(Boolean).map((n) => resolveLabelId(live, n))
        const nextLabels = op.kind === 'add_labels' ? [...new Set([...live.labels, ...ids])] : [...new Set(ids)]
        await updateTask(live.id, { labels: nextLabels })
      } else if (op.kind === 'reschedule' && op.due) {
        const [d, tm] = op.due.split('T')
        const cur = localDueOf(live.due, zone)
        const nextDue: Due = tm
          ? { date: d, time: tm, tz: zone }
          : cur?.time
            ? (dueFromView(live.due, { date: d, time: cur.time }, zone) ?? { date: d })
            : { date: d }
        await updateTask(live.id, { due: nextDue })
      } else if (op.kind === 'shift_days' && op.shiftDays) {
        const cur = localDueOf(live.due, zone)
        const nextDate = addDaysISO(cur?.date ?? logicalToday(), op.shiftDays)
        const nextDue: Due = cur?.time
          ? (dueFromView(live.due, { date: nextDate, time: cur.time }, zone) ?? { date: nextDate })
          : { date: nextDate }
        await updateTask(live.id, { due: nextDue })
      } else if (op.kind === 'move_waitlist') {
        const wg = isBuiltinWaitGroup(op.waitGroup) ? op.waitGroup : DEFAULT_WAIT_GROUP
        await updateTask(live.id, { due: null, start: null, wait_group: wg })
      } else if (op.kind === 'delete') {
        await mutateMany([{ entity: 'task', entityId: live.id, patch: { deleted_at: Date.now() } }])
      }
    }
  }

  const entries = [...snapshots.values()]
  if (!entries.length) return 0
  const watermark = (await db.outbox.orderBy('local').last())?.local ?? 0
  rollbackStore.set({
    id: uuid(),
    summary: preview.summary,
    count: entries.length,
    watermark,
    expiresAt: Date.now() + ROLLBACK_WINDOW_MS,
    entries,
    createdLabelIds,
  })
  return entries.length
}

export async function rollbackCalendarWorkflow(): Promise<boolean> {
  const rec = rollbackStore.get()
  if (!rec || Date.now() > rec.expiresAt) {
    rollbackStore.set(null)
    return false
  }
  const latestLocal = (await db.outbox.orderBy('local').last())?.local ?? 0
  if (latestLocal > rec.watermark) {
    rollbackStore.set(null)
    return false
  }
  rollbackStore.set(null)
  const now = Date.now()
  const changes: Change[] = []
  for (const entry of rec.entries) {
    if (entry.createdCopyId && entry.createdCopyId !== entry.originalId) {
      changes.push({ entity: 'task', entityId: entry.createdCopyId, patch: { deleted_at: now } })
    }
    changes.push({
      entity: 'task',
      entityId: entry.originalId,
      patch: { ...entry.snapshot },
    })
  }
  for (const lid of rec.createdLabelIds) {
    changes.push({ entity: 'label', entityId: lid, patch: { deleted_at: now } })
  }
  if (changes.length) await mutateMany(changes)
  return true
}

// ---- Local + AI Calendar Agent Planner ----

export interface PlanCalendarAgentOptions {
  text: string
  useAI: boolean
  connection?: string
  zone?: string
  selectedDays: readonly string[]
  selectedTasks: readonly Task[]
  allTasks: readonly Task[]
  projects: readonly Project[]
  labels: readonly Label[]
  places: readonly Place[]
  memberships: Map<string, Membership>
  visibleFrom: string
  visibleTo: string
  autoLocation: boolean
  locationContext: InferredLocationContext
  signal?: AbortSignal
}

const QUESTION_RE = /(准备什么|需要准备|要注意|注意什么|有哪些安排|有什么安排|日程概览|本周|这周|这一周|怎么用|如何框选|怎么多选|使用帮助|[？?]$)/
const WORKFLOW_DELETE_RE = /^(?:把这些|将所选|把所选|全部|统一)?(?:删除|移入回收站|删掉)/
const WORKFLOW_WAITLIST_RE = /(?:移回|放回|转入|移到)\s*(?:待安排|收件箱)/
const WORKFLOW_SHIFT_RE = /(?:统一|全部|整体)?\s*(顺延|推迟|延后|提前)\s*([0-9一二两三四五六七八九十]+)\s*天/
const WORKFLOW_RESCHEDULE_RE = /(?:统一|全部|都)?\s*(?:改期到|改到|移到|安排到)\s*(?:(\d{4})[年./-])?(\d{1,2})[月./-](\d{1,2})[日号]?/
const WORKFLOW_LABEL_SET_RE = /(?:统一|全部)?\s*(?:标签改为|改成|设为|修改标签为|换[成]?)\s*[「“"']?([\u4e00-\u9fa5A-Za-z0-9_-]{1,24})[」”"']?\s*(?:标签|分类)?$/
const WORKFLOW_LABEL_ADD_RE = /(?:统一|全部)?\s*(?:加上|添加|贴上|加个)\s*[「“"']?([\u4e00-\u9fa5A-Za-z0-9_-]{1,24})[」”"']?\s*(?:标签|分类)/
const WORKFLOW_PROJECT_RE = /(?:归入|加入|移入|放到|共享到|移动到)\s*[「“"']?([\u4e00-\u9fa5A-Za-z0-9_\-\s]{1,40}?)[」”"']?\s*(?:项目)?$/

function parseSmallCnInt(raw: string): number {
  if (/^\d+$/.test(raw)) return Number(raw)
  const map: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
  return map[raw] ?? 1
}

function buildContextTaskPool(opts: PlanCalendarAgentOptions, zone: string): Task[] {
  if (opts.selectedTasks.length > 0) return [...opts.selectedTasks].slice(0, 40)
  const today = logicalToday()
  const from = opts.selectedDays[0] ?? (opts.visibleFrom || today)
  const to = opts.selectedDays[opts.selectedDays.length - 1] ?? (opts.visibleTo || addDaysISO(today, 7))
  return opts.allTasks
    .filter((t) => {
      if (t.deleted_at || t.skipped || t.completed_at) return false
      const d = localDueOf(t.due, zone)?.date
      return !!d && d >= from && d <= to
    })
    .sort((a, b) => (localDueOf(a.due, zone)?.date ?? '').localeCompare(localDueOf(b.due, zone)?.date ?? ''))
    .slice(0, 40)
}

function buildLocalPreparationReply(
  text: string,
  pool: readonly Task[],
  places: readonly Place[],
  projects: readonly Project[],
  zone: string,
  selectedDays: readonly string[],
): string {
  if (/怎么框选|如何框选|怎么多选|使用帮助/.test(text)) {
    return [
      '• 电脑端在日历空白处按住拖动即可框选整天（顶部可切换「框选事项」），按住 Cmd/Ctrl 可跳选，Shift 可连选。',
      '• 选中后可直接在下方输入「归入某项目」「统一改标签为科研」「顺延 1 天」或询问当天需要准备什么。',
      '• 每次批量执行前都会先展示工作流确认卡，执行后在发生其他编辑前可一键回滚。',
    ].join('\n')
  }
  if (pool.length === 0) {
    const scopeText = selectedDays.length === 1 ? selectedDays[0] : selectedDays.length > 1 ? `已选 ${selectedDays.length} 天` : '当前时段'
    return `• ${scopeText}暂无待办日程，可直接输入事项名称在此日期新增安排。`
  }
  const placeMap = new Map(places.map((p) => [p.id, p]))
  const projMap = new Map(projects.map((p) => [p.id, p.name]))
  const bullets: string[] = []
  const withLoc: string[] = []
  const withNotes: string[] = []

  for (const t of pool.slice(0, 8)) {
    const due = dueDisplay(t, zone)
    const title = plain(t.title)
    const shownLoc = shownLocation(t, placeMap)
    const locName = shownLoc && !shownLoc.encrypted ? locationLabel(shownLoc) : ''
    const note = plain(t.description)
    const proj = t.project_id ? projMap.get(t.project_id) : ''
    bullets.push(`• ${due}｜${title}${proj ? `（${proj}）` : ''}${locName ? ` · 📍${locName}` : ''}`)
    if (locName) withLoc.push(`「${title}」前往 ${locName}`)
    if (note) withNotes.push(`「${title}」备注：${note.slice(0, 42)}`)
  }
  const summary: string[] = [...bullets.slice(0, 4)]
  if (pool.length > 4) summary.push(`• 另外还有 ${pool.length - 4} 项日程，建议留出缓冲时间。`)
  if (withLoc.length) summary.push(`• 出行提醒：${withLoc.slice(0, 2).join('；')}，请提前确认交通与路途耗时。`)
  if (withNotes.length) summary.push(`• 材料准备：${withNotes.slice(0, 2).join('；')}。`)
  return summary.join('\n')
}

async function runLocalCalendarAgent(opts: PlanCalendarAgentOptions): Promise<CalendarAgentOutcome> {
  const s = opts.text.trim()
  const zone = opts.zone ?? viewerZone()
  const tasksById = new Map(opts.allTasks.map((t) => [t.id, t]))
  const pool = buildContextTaskPool(opts, zone)
  const refToTaskId = new Map<string, string>()
  const allRefs: string[] = []
  pool.forEach((t, idx) => {
    const ref = `t${idx + 1}`
    refToTaskId.set(ref, t.id)
    allRefs.push(ref)
  })

  // 1. Check explicit batch management commands when tasks are selected
  if (opts.selectedTasks.length > 0) {
    let op: CalendarAgentOp | null = null
    const projMatch = WORKFLOW_PROJECT_RE.exec(s)
    const setLblMatch = WORKFLOW_LABEL_SET_RE.exec(s)
    const addLblMatch = WORKFLOW_LABEL_ADD_RE.exec(s)
    const shiftMatch = WORKFLOW_SHIFT_RE.exec(s)
    const reschedMatch = WORKFLOW_RESCHEDULE_RE.exec(s)

    if (WORKFLOW_DELETE_RE.test(s)) {
      op = { kind: 'delete', targetRefs: allRefs }
    } else if (WORKFLOW_WAITLIST_RE.test(s)) {
      op = { kind: 'move_waitlist', targetRefs: allRefs, waitGroup: DEFAULT_WAIT_GROUP }
    } else if (shiftMatch) {
      const sign = shiftMatch[1] === '提前' ? -1 : 1
      op = { kind: 'shift_days', targetRefs: allRefs, shiftDays: sign * parseSmallCnInt(shiftMatch[2]) }
    } else if (reschedMatch) {
      const y = reschedMatch[1] ? Number(reschedMatch[1]) : Number(logicalToday().slice(0, 4))
      const m = String(Number(reschedMatch[2])).padStart(2, '0')
      const d = String(Number(reschedMatch[3])).padStart(2, '0')
      op = { kind: 'reschedule', targetRefs: allRefs, due: `${y}-${m}-${d}` }
    } else if (projMatch) {
      const rawProj = projMatch[1].trim()
      const matched = opts.projects.find(
        (p) => !p.archived && !p.deleted_at && canEditTask({ project_id: p.id }, opts.memberships) &&
          (p.name.toLowerCase() === rawProj.toLowerCase() || p.name.includes(rawProj) || rawProj.includes(p.name)),
      )
      if (matched) op = { kind: 'set_project', targetRefs: allRefs, project: matched.name }
    } else if (addLblMatch) {
      op = { kind: 'add_labels', targetRefs: allRefs, labels: [addLblMatch[1].trim()] }
    } else if (setLblMatch) {
      op = { kind: 'set_labels', targetRefs: allRefs, labels: [setLblMatch[1].trim()] }
    }

    if (op) {
      const wf = buildWorkflowPreview([op], refToTaskId, tasksById, opts.projects, opts.labels, opts.memberships, zone)
      if (wf) return { mode: 'workflow', workflow: wf, source: 'local' }
    }
  }

  // 2. Check Q&A / preparation / weekly summary intent
  if (QUESTION_RE.test(s)) {
    return {
      mode: 'answer',
      reply: buildLocalPreparationReply(s, pool, opts.places, opts.projects, zone, opts.selectedDays),
      source: 'local',
    }
  }

  // 3. Multi-day selected without explicit date in input -> ask user to clarify day/time!
  const SENTINEL_DAY = '2099-01-01'
  const parsedProbe = await parseCapture({
    text: s,
    projects: opts.labels.map((l) => l.name),
    autoClassify: true,
    autoLocation: opts.autoLocation,
    locationContext: { savedPlaces: opts.locationContext.savedPlaces },
    defaultMinutes: null,
    defaultUrgent: false,
    useAI: false,
    zone,
    selectedDay: SENTINEL_DAY,
  })
  const probeHasExplicitDate =
    parsedProbe.tasks.length > 0 &&
    parsedProbe.tasks.every((t) => !!t.due && !t.due.startsWith(SENTINEL_DAY))

  if (!probeHasExplicitDate && opts.selectedDays.length > 1) {
    return {
      mode: 'clarify',
      question: `当前同时选中了 ${opts.selectedDays.length} 天，请选择要将该日程安排在哪一天，或补充明确日期与时间：`,
      suggestedDays: [...opts.selectedDays].slice(0, 10),
      draftTitle: parsedProbe.tasks[0]?.title || s,
      rawInput: s,
      source: 'local',
    }
  }

  if (!probeHasExplicitDate && opts.selectedDays.length === 0) {
    const base = opts.visibleFrom && /^\d{4}-\d\d-\d\d$/.test(opts.visibleFrom) ? logicalToday() : logicalToday()
    return {
      mode: 'clarify',
      question: '未检测到明确日期（也未在日历上选中某一天），请选择目标日期或输入具体时间：',
      suggestedDays: [base, addDaysISO(base, 1), addDaysISO(base, 2)],
      draftTitle: parsedProbe.tasks[0]?.title || s,
      rawInput: s,
      source: 'local',
    }
  }

  // 4. Single selected day (or explicit date in text) -> create on that day
  const singleDay = opts.selectedDays.length === 1 ? opts.selectedDays[0] : undefined
  const localCreated = await parseCapture({
    text: s,
    projects: opts.labels.map((l) => l.name),
    personalProjects: opts.projects.filter((p) => !p.archived && !p.deleted_at && !opts.memberships.has(p.id)).map((p) => p.name),
    autoClassify: true,
    autoLocation: opts.autoLocation,
    locationContext: { savedPlaces: opts.locationContext.savedPlaces },
    defaultMinutes: 10,
    defaultUrgent: false,
    useAI: false,
    zone,
    selectedDay: singleDay,
  })
  const drafts = localCreated.tasks.map((d) => ({
    ...d,
    due: d.due || singleDay || logicalToday(),
  }))
  return { mode: 'create', drafts, source: 'local' }
}

export async function planCalendarAgentRequest(opts: PlanCalendarAgentOptions): Promise<CalendarAgentOutcome> {
  opts.signal?.throwIfAborted()
  const zone = opts.zone ?? viewerZone()
  const enc = encryptionSnapshot()
  const canRemote =
    opts.useAI &&
    !enc.enabled &&
    !enc.migration &&
    !enc.recordMissing &&
    (typeof navigator === 'undefined' || navigator.onLine !== false) &&
    opts.text.trim().length <= 1500

  if (!canRemote) return runLocalCalendarAgent(opts)

  const pool = buildContextTaskPool(opts, zone)
  const placeMap = new Map(opts.places.map((p) => [p.id, p]))
  const projById = new Map(opts.projects.map((p) => [p.id, p]))
  const labelById = new Map(opts.labels.map((l) => [l.id, l.name]))
  const refToTaskId = new Map<string, string>()

  const serializedTasks = pool.map((t, idx) => {
    const ref = `t${idx + 1}`
    refToTaskId.set(ref, t.id)
    const loc = shownLocation(t, placeMap)
    const locStr = loc && !loc.encrypted ? locationLabel(loc) : ''
    const dueLoc = localDueOf(t.due, zone)
    const dueStr = dueLoc ? (dueLoc.time ? `${dueLoc.date}T${dueLoc.time}` : dueLoc.date) : ''
    return {
      ref,
      title: plain(t.title).slice(0, 200),
      ...(dueStr ? { due: dueStr } : {}),
      ...(t.deadline ? { deadline: t.deadline } : {}),
      ...(t.project_id ? { project: (projById.get(t.project_id)?.name ?? '').slice(0, 64) } : {}),
      ...(t.labels[0] && labelById.get(t.labels[0]) ? { category: labelById.get(t.labels[0])!.slice(0, 48) } : {}),
      ...(locStr ? { location: locStr.slice(0, 120) } : {}),
      ...(plain(t.description) ? { notes: plain(t.description).slice(0, 240) } : {}),
      ...(t.recurrence && !t.series_id ? { recurring: true } : {}),
      ...(t.project_id && opts.memberships.has(t.project_id) ? { shared: true } : {}),
      ...(!canEditTask(t, opts.memberships) ? { readOnly: true } : {}),
    }
  })

  const writableProjects = opts.projects
    .filter((p) => !p.archived && !p.deleted_at && canEditTask({ project_id: p.id }, opts.memberships))
    .slice(0, 32)
    .map((p) => ({ name: p.name.slice(0, 64), ...(opts.memberships.has(p.id) ? { shared: true } : {}) }))

  const categories = [...new Set(['科研', '教学', '学习', '工作', '生活', '其他', ...opts.labels.map((l) => l.name)])]
    .filter((c) => c && c.length <= 48)
    .slice(0, 32)

  interface ServerAgentResponse {
    mode: 'workflow' | 'answer' | 'create' | 'clarify'
    reply?: string
    clarify?: { question: string; suggestedDays?: string[]; draftTitle?: string }
    operations?: CalendarAgentOp[]
    creates?: Array<{
      title: string
      notes: string
      project: string
      targetProject?: string
      due: string
      location?: string
      locationHint?: string
    }>
  }

  try {
    const res = await request<ServerAgentResponse>(
      'POST',
      '/api/meteor/calendar-agent',
      {
        connection: opts.connection,
        text: opts.text.trim(),
        consent: true,
        zone,
        selectedDays: opts.selectedDays.slice(0, 45),
        viewFrom: opts.visibleFrom || undefined,
        viewTo: opts.visibleTo || undefined,
        tasks: serializedTasks,
        writableProjects,
        categories,
        autoLocation: opts.autoLocation,
        locationContext: opts.autoLocation ? toServerLocationContext(opts.locationContext) : undefined,
      },
      false,
      { signal: opts.signal, timeoutMs: 36_000 },
    )
    opts.signal?.throwIfAborted()

    if (res.mode === 'answer' && res.reply) {
      return { mode: 'answer', reply: res.reply, source: 'ai' }
    }
    if (res.mode === 'clarify' && res.clarify?.question) {
      return {
        mode: 'clarify',
        question: res.clarify.question,
        suggestedDays: res.clarify.suggestedDays?.length ? res.clarify.suggestedDays : [...opts.selectedDays],
        draftTitle: res.clarify.draftTitle || opts.text.trim(),
        rawInput: opts.text.trim(),
        source: 'ai',
      }
    }
    if (res.mode === 'workflow' && res.operations?.length) {
      const tasksById = new Map(opts.allTasks.map((t) => [t.id, t]))
      const wf = buildWorkflowPreview(res.operations, refToTaskId, tasksById, opts.projects, opts.labels, opts.memberships, zone)
      if (wf) return { mode: 'workflow', workflow: wf, source: 'ai' }
    }
    if (res.mode === 'create' && res.creates?.length) {
      const singleDay = opts.selectedDays.length === 1 ? opts.selectedDays[0] : undefined
      const drafts: CaptureTask[] = res.creates.map((c) => {
        const matchedProj = c.targetProject
          ? opts.projects.find((p) => !p.archived && !p.deleted_at && p.name === c.targetProject && canEditTask({ project_id: p.id }, opts.memberships))
          : undefined
        const locFallback = opts.autoLocation && !c.location ? extractLocalLocation(c.title, opts.locationContext.savedPlaces) : null
        const locQuery = opts.autoLocation ? (c.location?.trim() || locFallback?.location || '') : ''
        const locHint = opts.autoLocation ? (c.locationHint?.trim() || locFallback?.locationHint || '') : ''
        const finalDue = (c.due && captureDue(c.due, zone) ? c.due : singleDay) || logicalToday()
        return {
          title: c.title.trim(),
          notes: c.notes?.trim() || '',
          project: c.project || '',
          ...(matchedProj ? { projectId: matchedProj.id, shared: opts.memberships.has(matchedProj.id) } : {}),
          due: finalDue,
          zone,
          reminderMinutes: null,
          urgent: false,
          ...(locQuery ? {
            locationQuery: locQuery,
            ...(locHint ? { locationHint: locHint } : {}),
            locationState: 'pending' as const,
          } : {}),
        }
      })
      return { mode: 'create', drafts, source: 'ai' }
    }
  } catch (err) {
    opts.signal?.throwIfAborted()
    if (!(err instanceof ApiError)) {
      return runLocalCalendarAgent(opts)
    }
  }
  return runLocalCalendarAgent(opts)
}

export function buildDirectQuickWorkflow(
  kind: 'set_project' | 'set_labels' | 'shift_plus_1' | 'move_waitlist',
  selectedTasks: readonly Task[],
  allTasks: readonly Task[],
  projects: readonly Project[],
  labels: readonly Label[],
  memberships: Map<string, Membership>,
  zone: string,
  param?: string,
): CalendarWorkflowPreview | null {
  if (!selectedTasks.length) return null
  const refToTaskId = new Map<string, string>()
  const refs: string[] = []
  selectedTasks.slice(0, 40).forEach((t, i) => {
    const ref = `t${i + 1}`
    refToTaskId.set(ref, t.id)
    refs.push(ref)
  })
  let op: CalendarAgentOp
  if (kind === 'set_project') {
    op = param ? { kind: 'set_project', targetRefs: refs, project: param } : { kind: 'set_project', targetRefs: refs, clearProject: true }
  } else if (kind === 'set_labels') {
    op = { kind: 'set_labels', targetRefs: refs, labels: param ? [param] : [] }
  } else if (kind === 'shift_plus_1') {
    op = { kind: 'shift_days', targetRefs: refs, shiftDays: 1 }
  } else {
    op = { kind: 'move_waitlist', targetRefs: refs, waitGroup: DEFAULT_WAIT_GROUP }
  }
  const tasksById = new Map(allTasks.map((t) => [t.id, t]))
  return buildWorkflowPreview([op], refToTaskId, tasksById, projects, labels, memberships, zone)
}
