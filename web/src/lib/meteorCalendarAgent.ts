import { planningHints } from './meteorMemory'
import { memoryLabel } from './meteorMemoryRules'
// Calendar selection state, grouped-by-day summary, local + AI Calendar Management
// Agent planner, structured workflow preview/executor, and single-step short-window
// rollback that automatically invalidates upon any subsequent outbox mutation.
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { PREFIX } from './crypto'
import { addDaysISO, dueFromView, localDueOf, logicalToday, viewerZone, viewedTask } from './dates'
import { db } from './db'
import { encryptionSnapshot } from './e2ee'
import { uuid } from './ids'
import { labelKey, LABEL_PALETTE } from './labels'
import { locationLabel, shownLocation } from './locations'
import { captureDue } from './meteorCapture'
import { extractLocalLocation, type InferredLocationContext } from './meteorLocations'
import {
  buildCanonicalRecurrence,
  endDateForWeeks,
  extractLocalChineseRecurrence,
  formatRecurrenceChinese,
  parseCnNumber,
  rangeProjectionCap,
  rewriteRecurrenceEnd,
  rewriteRecurrenceInterval,
} from './meteorRecurrence'
import { formatAbsoluteReminderAt } from './meteorReminders'
import { DEFAULT_WAIT_GROUP, isBuiltinWaitGroup } from './meteorWaitlist'
import { occurrencesInRange } from './occurrences'
import { getDeviceId, mutateMany, setRecurrence, updateTask, type Change } from './ops'
import { firstOccurrence, parseRule, previewOccurrences } from './recurrence'
import { isReusable } from './reusable'
import { addReminder, deleteReminder } from './reminders'
import { canEditTask, membershipMap } from './sharing'
import { createStore } from './store'
import type { Due, Label, Membership, Place, Project, Reminder, Task } from './types'
import { Partition, readWorkspaceState, workspaceIdFor } from './workspaces'
import { classifyCaptureFailure, parseCapture, type CaptureImage, type CaptureTask } from '../meteor/parse'
import { intakeMode, missingMaterial, targetDay, validActions, type ClarifyAction, type IntakeChoice, type IntakeMode } from '../meteor/intake'
import { visibleForPlanning } from './meteorIntervals'
import { readScheduleLink } from './meteorLinks'
import { planningRange, selectPlanningTasks } from './meteorPlanning'
import { submitAndPollMeteorJob, type JobPollPhase } from '../meteor/jobClient'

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
  const minSelDay = sel.selectedDays[0] ?? ''
  const maxSelDay = sel.selectedDays[sel.selectedDays.length - 1] ?? ''
  const today = logicalToday()

  for (const raw of tasks) {
    if (raw.deleted_at || raw.skipped || raw.completed_at) continue
    const viewed = viewedTask(raw, zone)
    const d = viewed.due?.date ?? ''
    const matchedDays: string[] = []
    if (d && wholeDays.has(d)) matchedDays.push(d)
    if (wholeDays.size > 0 && raw.recurrence && !raw.series_id && raw.due && minSelDay && maxSelDay) {
      const cap = rangeProjectionCap(minSelDay, maxSelDay)
      const { projections } = occurrencesInRange(raw, tasks, today, minSelDay, maxSelDay, zone, cap)
      for (const proj of projections) {
        if (wholeDays.has(proj.date) && !matchedDays.includes(proj.date)) matchedDays.push(proj.date)
      }
    }
    const explicitlyPicked = explicitIds.has(raw.id)
    if (!matchedDays.length && !explicitlyPicked) continue
    if (!seenIds.has(raw.id)) {
      seenIds.add(raw.id)
      pickedTasks.push(raw)
    }
    const bucketDays = matchedDays.length ? matchedDays : [d || '未排期']
    for (const key of bucketDays) {
      const arr = byDay.get(key)
      if (arr) {
        if (!arr.some((x) => x.id === raw.id)) arr.push(raw)
      } else {
        byDay.set(key, [raw])
      }
    }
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
  | 'set_recurrence'
  | 'set_reminder'

export type ReminderMutationMode = 'replace_matched' | 'add' | 'replace_all'

export interface CalendarAgentOp {
  kind: AgentOpKind
  targetRefs: string[]
  project?: string
  /** Locked target project ID resolved at preview time (P0-2). */
  projectId?: string
  /** Locked target workspace ID verified at execution time (P0-2). */
  targetWorkspaceId?: string | null
  /** Locked target shared status verified at execution time (P0-2). */
  targetShared?: boolean
  /** Human-readable disambiguated target label (e.g. "个人 / 展览" or "团队 / 展览 · 2 人可见"). */
  targetProjectDisplay?: string
  clearProject?: boolean
  labels?: string[]
  due?: string
  shiftDays?: number
  waitGroup?: string
  recurrence?: string
  clearRecurrence?: boolean
  reminderMinutes?: number | null
  urgent?: boolean
  clearReminder?: boolean
  /** P0-4: default 'replace_matched' preserves deadline/location & other-device reminders. */
  reminderMode?: ReminderMutationMode
}

export class WorkflowTargetChangedError extends Error {}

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

export type CalendarAgentOutcome = {
  requestMode?: IntakeMode
  disclosure?: string
  effort?: string
  failed?: boolean
  failureReason?: string
  actions?: ClarifyAction[]
  quickReplies?: string[]
  question?: string
  questionSource?: 'local' | 'ai'
} & (
  | { mode: 'answer'; reply: string; source: 'ai' | 'local'; imagesUnsupported?: boolean }
  | { mode: 'clarify'; question: string; suggestedDays: string[]; draftTitle: string; rawInput: string; source: 'ai' | 'local' }
  | { mode: 'workflow'; workflow: CalendarWorkflowPreview; source: 'ai' | 'local' }
  | { mode: 'create'; drafts: CaptureTask[]; source: 'ai' | 'local' }
)

function dueDisplay(task: Task, zone: string): string {
  const loc = localDueOf(task.due, zone)
  if (!loc) return '待安排'
  return loc.time ? `${loc.date} ${loc.time}` : loc.date
}

/** Disambiguated project label showing personal vs shared visibility and member count (P0-2). */
export function formatProjectScopeLabel(
  p: Project,
  memberships: Map<string, Membership>,
  workspaceNames?: ReadonlyMap<string, string>,
): string {
  const m = memberships.get(p.id)
  const wsName = p.workspace_id ? workspaceNames?.get(p.workspace_id) : undefined
  if (m) {
    const prefix = wsName || '团队'
    const count = m.members?.length ?? 0
    return count > 0 ? `${prefix} / ${p.name} · ${count} 人可见` : `${prefix} / ${p.name} · 共享`
  }
  return `${wsName || '个人'} / ${p.name}`
}

function resolveWritableProjectTarget(
  op: CalendarAgentOp,
  projects: readonly Project[],
  memberships: Map<string, Membership>,
): { match?: Project; ambiguous?: Project[] } {
  const writable = projects.filter(
    (p) => !p.archived && !p.deleted_at && !isReusable(p) && canEditTask({ project_id: p.id }, memberships),
  )
  if (op.projectId) {
    const exact = writable.find((p) => p.id === op.projectId)
    return exact ? { match: exact } : {}
  }
  const name = op.project?.trim().toLowerCase()
  if (!name) return {}
  const hits = writable.filter((p) => p.name.toLowerCase() === name)
  if (hits.length === 1) return { match: hits[0] }
  if (hits.length > 1) return { ambiguous: hits }
  return {}
}

function collectSubtreeTasks(rootId: string, allTasks: readonly Task[]): Task[] {
  const byParent = new Map<string, Task[]>()
  const byId = new Map<string, Task>()
  for (const t of allTasks) {
    if (t.deleted_at) continue
    byId.set(t.id, t)
    if (t.parent_id) {
      const arr = byParent.get(t.parent_id)
      if (arr) arr.push(t)
      else byParent.set(t.parent_id, [t])
    }
  }
  const root = byId.get(rootId)
  if (!root) return []
  const out: Task[] = [root]
  const seen = new Set<string>([root.id])
  for (let i = 0; i < out.length && out.length < 500; i++) {
    const kids = byParent.get(out[i].id) ?? []
    for (const k of kids) {
      if (!seen.has(k.id)) {
        seen.add(k.id)
        out.push(k)
      }
    }
  }
  return out
}

function isReminderTargeted(r: Reminder, mode: ReminderMutationMode, currentDeviceId?: string): boolean {
  if (r.deleted_at || r.kind === 'arrive' || r.kind === 'leave') return false
  if (mode === 'add') return false
  if (mode === 'replace_all') return true
  // Default 'replace_matched': preserve deadline reminders and reminders locked to another device (P0-4).
  if (r.kind === 'deadline') return false
  const only = (r.only_device ?? '').trim()
  if (only && (!currentDeviceId || only !== currentDeviceId)) return false
  return true
}

function formatSingleReminderLabel(r: Reminder, zone: string, currentDeviceId?: string): string {
  const only = (r.only_device ?? '').trim()
  const devTag = only ? (currentDeviceId && only === currentDeviceId ? '仅本机' : '仅原设备') : ''
  const kindTag = r.kind === 'deadline' ? '截止提醒' : r.urgent ? '紧急闹钟' : '普通通知'
  let when = ''
  if (r.kind === 'relative' || r.kind === 'deadline') {
    const lead = Math.max(0, -(r.offset_minutes ?? 0))
    when = lead === 0 ? '准时' : lead >= 60 && lead % 60 === 0 ? `提前 ${lead / 60} 小时` : `提前 ${lead} 分钟`
  } else if (typeof r.fire_at === 'number' && r.fire_at > 0) {
    when = formatAbsoluteReminderAt(r.fire_at, zone).replace('T', ' ')
  }
  return [when, kindTag, devTag].filter(Boolean).join('·')
}

function formatRecurrencePreviewWithDates(ruleStr: string, task: Task, zone: string): string {
  const label = formatRecurrenceChinese(ruleStr)
  const parsed = parseRule(ruleStr)
  if (!parsed.ok) return label
  const today = logicalToday()
  const baseDate = localDueOf(task.due, zone)?.date ?? firstOccurrence(parsed.rule, today)
  const upcoming = previewOccurrences(parsed.rule, baseDate, today, 0, 2)
  const nextDate = baseDate >= today ? baseDate : (upcoming[0] ?? baseDate)
  const parts = [label]
  if (nextDate) parts.push(`下次 ${nextDate}`)
  if (parsed.rule.until) parts.push(`末次不晚于 ${parsed.rule.until}`)
  return parts.join(' · ')
}

export interface WorkflowPreviewExtras {
  reminders?: readonly Reminder[]
  currentDeviceId?: string
  workspaceNames?: ReadonlyMap<string, string>
}

export function buildWorkflowPreview(
  operations: readonly CalendarAgentOp[],
  refToTaskId: ReadonlyMap<string, string>,
  tasksById: ReadonlyMap<string, Task>,
  projects: readonly Project[],
  labels: readonly Label[],
  memberships: Map<string, Membership>,
  zone: string,
  extras?: WorkflowPreviewExtras,
): CalendarWorkflowPreview | null {
  const labelMap = new Map(labels.map((l) => [l.id, l.name]))
  const projById = new Map(projects.map((p) => [p.id, p]))
  const allTasksList = [...tasksById.values()]
  const remsByTask = new Map<string, Reminder[]>()
  for (const r of extras?.reminders ?? []) {
    if (r.deleted_at || r.kind === 'arrive' || r.kind === 'leave') continue
    const arr = remsByTask.get(r.task_id)
    if (arr) arr.push(r)
    else remsByTask.set(r.task_id, [r])
  }

  const itemMap = new Map<string, WorkflowPreviewItem>()
  const normalizedOps: CalendarAgentOp[] = []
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
      const resolved = op.clearProject ? {} : resolveWritableProjectTarget(op, projects, memberships)
      if (!op.clearProject && !resolved.match) continue
      const targetProj = resolved.match
      const targetDisplay = targetProj
        ? formatProjectScopeLabel(targetProj, memberships, extras?.workspaceNames)
        : '未归入项目'
      const isShared = !!(targetProj && memberships.has(targetProj.id))
      if (isShared && targetProj) sharedProjectWarning = targetDisplay
      normalizedOps.push({
        ...op,
        project: targetProj?.name,
        projectId: targetProj?.id,
        targetWorkspaceId: targetProj ? (targetProj.workspace_id ?? null) : null,
        targetShared: isShared,
        targetProjectDisplay: targetDisplay,
      })
      summaries.push(targetProj ? `归入项目「${targetDisplay}」` : '移出当前项目')
      for (const t of editableTasks) {
        if ((t.project_id ?? null) === (targetProj?.id ?? null)) continue
        const curProj = t.project_id ? projById.get(t.project_id) : undefined
        const curName = curProj ? formatProjectScopeLabel(curProj, memberships, extras?.workspaceNames) : '未归入项目'
        const subCount = Math.max(0, collectSubtreeTasks(t.id, allTasksList).length - 1)
        const nextWithSubs = subCount > 0 ? `${targetDisplay}（含 ${subCount} 个子任务）` : targetDisplay
        itemMap.set(t.id, {
          taskId: t.id,
          title: plain(t.title),
          beforeText: curName,
          afterText: nextWithSubs,
          recurring: !!t.recurrence && !t.series_id,
          included: true,
        })
      }
      continue
    }

    normalizedOps.push(op)
    if (op.kind === 'add_labels' || op.kind === 'set_labels') {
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
    } else if (op.kind === 'set_recurrence') {
      const clearing = op.clearRecurrence || !op.recurrence?.trim()
      const parsedRule = !clearing && op.recurrence ? parseRule(op.recurrence.trim()) : null
      if (!clearing && !parsedRule?.ok) continue
      const canonical = parsedRule?.ok ? parsedRule.canonical : ''
      const nextShort = clearing ? '不重复' : formatRecurrenceChinese(canonical)
      summaries.push(clearing ? '取消重复' : `重复改为「${nextShort}」`)
      for (const t of editableTasks) {
        itemMap.set(t.id, {
          taskId: t.id,
          title: plain(t.title),
          beforeText: formatRecurrenceChinese(t.recurrence),
          afterText: clearing ? '不重复' : formatRecurrencePreviewWithDates(canonical, t, zone),
          recurring: !!t.recurrence && !t.series_id,
          included: true,
        })
      }
    } else if (op.kind === 'set_reminder') {
      const clearing = !!op.clearReminder || op.reminderMinutes == null
      const mode: ReminderMutationMode = op.reminderMode ?? 'replace_matched'
      const lead = op.reminderMinutes ?? 0
      const urgent = !!op.urgent
      const leadLabel = lead === 0 ? '准时提醒' : lead >= 60 && lead % 60 === 0 ? `提前 ${lead / 60} 小时` : `提前 ${lead} 分钟`
      const modeVerb = mode === 'add' ? '新增' : mode === 'replace_all' ? '替换全部为' : '改为'
      const nextText = clearing
        ? (mode === 'replace_all' ? '关闭全部提醒' : '关闭匹配提醒')
        : `${modeVerb} ${leadLabel}（${urgent ? '紧急闹钟' : '普通通知'}）`
      summaries.push(clearing ? '批量关闭提醒' : `批量提醒 · ${leadLabel}`)
      for (const t of editableTasks) {
        const taskRems = remsByTask.get(t.id) ?? []
        const preservedCount = taskRems.filter((r) => !isReminderTargeted(r, mode, extras?.currentDeviceId)).length
        const beforeRemText = taskRems.length
          ? taskRems.map((r) => formatSingleReminderLabel(r, zone, extras?.currentDeviceId)).join(' / ')
          : '无提醒'
        const afterWithKeep = preservedCount > 0 && mode !== 'replace_all'
          ? `${nextText}（保留其余 ${preservedCount} 条）`
          : nextText
        const prev = itemMap.get(t.id)
        itemMap.set(t.id, {
          taskId: t.id,
          title: plain(t.title),
          beforeText: prev ? `${prev.beforeText} · ${beforeRemText}` : beforeRemText,
          afterText: prev ? `${prev.afterText} · ${afterWithKeep}` : afterWithKeep,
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
    operations: normalizedOps,
    refToTaskId: new Map(refToTaskId),
    items,
    sharedProjectWarning,
    skippedReadOnlyCount,
  }
}

// ---- Single-step short-window rollback invalidated on any other outbox edit ----

interface TaskRollbackEntry {
  originalId: string
  /** Every created cross-scope copy ID (root copy + descendant copies) to soft-delete on rollback (P0-2). */
  createdCopyIds?: string[]
  snapshot: Pick<
    Task,
    'project_id' | 'section_id' | 'parent_id' | 'workspace_id' | 'labels' | 'due' | 'start' | 'start_time' | 'recurrence' | 'wait_group' | 'deleted_at'
  >
}

interface ReminderRollbackEntry {
  taskId: string
  previousReminders: Reminder[]
  createdReminderIds: string[]
}

export interface CalendarRollbackRecord {
  id: string
  summary: string
  count: number
  watermark: number
  expiresAt: number
  entries: TaskRollbackEntry[]
  createdLabelIds: string[]
  reminderRollbacks?: ReminderRollbackEntry[]
  /** Run the same live permission and revision check from the calendar toolbar. */
  undoReviewedMove?: () => Promise<boolean>
}

const ROLLBACK_WINDOW_MS = 90_000
const rollbackStore = createStore<CalendarRollbackRecord | null>('meteorCalendarRollback', null)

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

async function applyRollbackChanges(
  entries: readonly TaskRollbackEntry[],
  createdLabelIds: readonly string[],
  reminderRollbacks: readonly ReminderRollbackEntry[],
): Promise<void> {
  const now = Date.now()
  const changes: Change[] = []
  const copyIdsToDelete = new Set<string>()
  for (const entry of entries) {
    for (const cid of entry.createdCopyIds ?? []) {
      if (cid && cid !== entry.originalId) copyIdsToDelete.add(cid)
    }
  }
  for (const cid of copyIdsToDelete) {
    changes.push({ entity: 'task', entityId: cid, patch: { deleted_at: now } })
    const copyRems = await db.reminders.where('task_id').equals(cid).toArray()
    for (const cr of copyRems) {
      if (!cr.deleted_at) changes.push({ entity: 'reminder', entityId: cr.id, patch: { deleted_at: now } })
    }
  }
  for (const entry of entries) {
    changes.push({
      entity: 'task',
      entityId: entry.originalId,
      patch: { ...entry.snapshot },
    })
  }
  for (const lid of createdLabelIds) {
    changes.push({ entity: 'label', entityId: lid, patch: { deleted_at: now } })
  }
  for (const rb of reminderRollbacks) {
    for (const cid of rb.createdReminderIds) {
      changes.push({ entity: 'reminder', entityId: cid, patch: { deleted_at: now } })
    }
    for (const prev of rb.previousReminders) {
      changes.push({
        entity: 'reminder',
        entityId: prev.id,
        patch: {
          deleted_at: null,
          kind: prev.kind,
          offset_minutes: prev.offset_minutes ?? null,
          fire_at: prev.fire_at ?? null,
          urgent: !!prev.urgent,
          only_device: prev.only_device ?? '',
        },
      })
    }
  }
  if (changes.length) await mutateMany(changes)
}

function verifyLockedProjectTarget(
  op: CalendarAgentOp,
  projById: ReadonlyMap<string, Project>,
  memberships: Map<string, Membership>,
): Project | null {
  if (op.clearProject) return null
  if (!op.projectId) {
    throw new WorkflowTargetChangedError('目标项目未锁定，已中止执行，请重新选择具体项目后预览确认。')
  }
  const target = projById.get(op.projectId)
  if (!target || target.archived || target.deleted_at || isReusable(target)) {
    throw new WorkflowTargetChangedError('目标项目已归档或不存在，请重新预览后再执行。')
  }
  if (!canEditTask({ project_id: target.id }, memberships)) {
    throw new WorkflowTargetChangedError('已失去目标项目的编辑权限，已中止移动。')
  }
  if (op.targetWorkspaceId !== undefined && (target.workspace_id ?? null) !== op.targetWorkspaceId) {
    throw new WorkflowTargetChangedError('目标项目所属工作区已变更，已中止移动，请重新预览确认。')
  }
  if (op.targetShared !== undefined && memberships.has(target.id) !== op.targetShared) {
    throw new WorkflowTargetChangedError('目标项目的共享范围已变更，已中止移动，请重新预览确认。')
  }
  return target
}

function validateWorkflowBeforeExecution(
  preview: CalendarWorkflowPreview,
  projById: ReadonlyMap<string, Project>,
  memberships: Map<string, Membership>,
): void {
  for (const op of preview.operations) {
    if (op.kind === 'set_project') {
      verifyLockedProjectTarget(op, projById, memberships)
    } else if (op.kind === 'set_reminder' && !op.clearReminder) {
      if (op.reminderMinutes != null && (!Number.isFinite(op.reminderMinutes) || op.reminderMinutes < 0 || op.reminderMinutes > 525600)) {
        throw new Error('批量提醒提前量无效（须为 0 至 525600 分钟），已中止执行。')
      }
    }
  }
}

export async function executeCalendarWorkflow(
  preview: CalendarWorkflowPreview,
  zone = viewerZone(),
  reviewedMove?: { onRecorded: (id: string, publish: (undo: () => Promise<boolean>) => void) => void },
): Promise<number> {
  const includedIds = new Set(preview.items.filter((i) => i.included).map((i) => i.taskId))
  if (!includedIds.size) return 0

  const state = await readWorkspaceState()
  const allProjects = await db.projects.toArray()
  const memberships = await membershipMap()
  const projById = new Map(allProjects.map((p) => [p.id, p]))
  // P0-2 & P0-4: validate ALL locked targets and reminder arguments before writing anything!
  validateWorkflowBeforeExecution(preview, projById, memberships)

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
  const reminderRollbacks = new Map<string, ReminderRollbackEntry>()
  const recordSnap = (t: Task) => {
    if (snapshots.has(t.id)) return
    snapshots.set(t.id, {
      originalId: t.id,
      snapshot: {
        project_id: t.project_id,
        section_id: t.section_id,
        parent_id: t.parent_id,
        workspace_id: t.workspace_id ?? null,
        labels: [...t.labels],
        due: t.due ? { ...t.due } : null,
        start: t.start ?? null,
        start_time: t.start_time ?? null,
        recurrence: t.recurrence ?? null,
        wait_group: t.wait_group,
        deleted_at: t.deleted_at,
        ...(reviewedMove && t.sector ? { sector: t.sector } : {}),
      },
    })
    currentIdOf.set(t.id, t.id)
  }

  const myDeviceId = preview.operations.some((op) => op.kind === 'set_reminder') ? await getDeviceId() : ''

  try {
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
          const targetProj = verifyLockedProjectTarget(op, projById, memberships)
          const nextProjId = targetProj ? targetProj.id : null
          if (live.project_id === nextProjId) continue
          // P0-2: snapshot the entire parent -> child -> grandchild subtree before moving!
          const allBefore = await db.tasks.toArray()
          const subtree = collectSubtreeTasks(live.id, allBefore)
          for (const node of subtree) {
            recordSnap(node)
            const nodeRems = (await db.reminders.where('task_id').equals(node.id).toArray()).filter((r) => !r.deleted_at)
            if (nodeRems.length && !reminderRollbacks.has(node.id)) {
              reminderRollbacks.set(node.id, { taskId: node.id, previousReminders: nodeRems, createdReminderIds: [] })
            }
          }
          const newId = await updateTask(live.id, { project_id: nextProjId })
          if (newId !== live.id) {
            currentIdOf.set(origId, newId)
            const allAfter = await db.tasks.toArray()
            const copiedTree = collectSubtreeTasks(newId, allAfter)
            const snap = snapshots.get(origId)
            if (snap) {
              snap.createdCopyIds = [...new Set([...(snap.createdCopyIds ?? []), ...copiedTree.map((c) => c.id)])]
            }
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
          await updateTask(live.id, { due: nextDue }, reviewedMove ? { remindersReviewed: true } : undefined)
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
        } else if (op.kind === 'set_recurrence') {
          const clearing = op.clearRecurrence || !op.recurrence?.trim()
          if (clearing) {
            await setRecurrence(live.id, null, { today: logicalToday() })
          } else {
            const parsed = parseRule(op.recurrence!.trim())
            if (parsed.ok) {
              if (!live.due) {
                await updateTask(live.id, { due: { date: firstOccurrence(parsed.rule, logicalToday()) } })
              }
              await setRecurrence(live.id, parsed.canonical, { today: logicalToday() })
            }
          }
        } else if (op.kind === 'set_reminder') {
          // P0-4: create-before-delete + preserve deadline/other-device reminders in default mode!
          const mode: ReminderMutationMode = op.reminderMode ?? 'replace_matched'
          const existing = await db.reminders.where('task_id').equals(live.id).toArray()
          const toDelete = existing.filter((r) => isReminderTargeted(r, mode, myDeviceId))
          let rb = reminderRollbacks.get(live.id)
          if (!rb) {
            rb = { taskId: live.id, previousReminders: [], createdReminderIds: [] }
            reminderRollbacks.set(live.id, rb)
          }
          if (!op.clearReminder && op.reminderMinutes != null) {
            const lead = Math.max(0, Math.min(525600, Math.round(op.reminderMinutes)))
            const remId = await addReminder(live.id, {
              kind: 'relative',
              offset_minutes: lead === 0 ? 0 : -lead,
              urgent: !!op.urgent,
            })
            rb.createdReminderIds.push(remId)
          }
          for (const r of toDelete) {
            if (!rb.previousReminders.some((p) => p.id === r.id)) rb.previousReminders.push(r)
            await deleteReminder(r.id)
          }
        }
      }
    }
  } catch (err) {
    // P0-4: immediately restore any partial mutations so failed batches leave ZERO corrupted state!
    await applyRollbackChanges([...snapshots.values()], createdLabelIds, [...reminderRollbacks.values()]).catch(() => undefined)
    throw err
  }

  const entries = [...snapshots.values()]
  if (!entries.length) return 0
  const watermark = (await db.outbox.orderBy('local').last())?.local ?? 0
  const id = uuid()
  const record: CalendarRollbackRecord = {
    id,
    summary: preview.summary,
    count: preview.items.filter((i) => i.included).length,
    watermark,
    expiresAt: Date.now() + ROLLBACK_WINDOW_MS,
    entries,
    createdLabelIds,
    ...(reminderRollbacks.size > 0 ? { reminderRollbacks: [...reminderRollbacks.values()] } : {}),
  }
  // A reviewed move wraps this workflow in an outer transaction. Announce its
  // undo only after that transaction has successfully committed.
  if (reviewedMove) reviewedMove.onRecorded(id, undoReviewedMove => rollbackStore.set({ ...record, undoReviewedMove }))
  else rollbackStore.set(record)
  return preview.items.filter((i) => i.included).length
}

export async function rollbackCalendarWorkflow(expectedId?: string): Promise<boolean> {
  const rec = rollbackStore.get()
  if (expectedId && rec?.id !== expectedId) return false
  if (!rec || Date.now() > rec.expiresAt) {
    rollbackStore.set(null)
    return false
  }
  if (rec.undoReviewedMove && !expectedId) {
    try { return await rec.undoReviewedMove() } catch (error) {
      if (!(error instanceof WorkflowTargetChangedError)) throw error
      if (rollbackStore.get()?.id === rec.id) rollbackStore.set(null)
      return false
    }
  }
  const latestLocal = (await db.outbox.orderBy('local').last())?.local ?? 0
  if (rollbackStore.get()?.id !== rec.id) return false
  if (latestLocal > rec.watermark) {
    rollbackStore.set(null)
    return false
  }
  rollbackStore.set(null)
  if (rec.undoReviewedMove) {
    // Only these two fields can change in a reviewed move. Relative reminders
    // follow due automatically. Never synthesize a new default reminder here.
    await mutateMany(rec.entries.map(({ originalId, snapshot }) => ({
      entity: 'task', entityId: originalId,
      patch: { due: snapshot.due, ...('sector' in snapshot ? { sector: snapshot.sector } : {}) },
    })), { remindersReviewed: true })
  } else await applyRollbackChanges(rec.entries, rec.createdLabelIds, rec.reminderRollbacks ?? [])
  return true
}

// ---- Local + AI Calendar Agent Planner ----

export interface PlanCalendarAgentOptions {
  omitMemory?: boolean
  modeChoice?: IntakeChoice
  shareCandidates?: boolean
  sourceProvided?: boolean
  pendingReminders?: { drafts: readonly CaptureTask[]; defaultMinutes: number | null }
  text: string
  images?: CaptureImage[]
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
  /** Optional privacy filters for AI context disclosure (Section 4). */
  omitNotesAndLocation?: boolean
  selectedOnly?: boolean
  signal?: AbortSignal
  onJobId?: (jobId: string) => void
  onPhase?: (phase: JobPollPhase) => void
}

const QUESTION_RE = /(准备什么|需要准备|要注意|注意什么|有哪些安排|有什么安排|日程概览|本周|这周|这一周|怎么用|如何框选|怎么多选|使用帮助|[？?]$)/
const WORKFLOW_DELETE_RE = /^(?:把这些|将所选|把所选|全部|统一)?(?:删除|移入回收站|删掉)/
const WORKFLOW_WAITLIST_RE = /(?:移回|放回|转入|移到)\s*(?:待安排|收件箱)/
const WORKFLOW_SHIFT_RE = /(?:统一|全部|整体)?\s*(顺延|推迟|延后|提前)\s*([0-9一二两三四五六七八九十百]{1,4})\s*天/
const WORKFLOW_RESCHEDULE_RE = /(?:统一|全部|都)?\s*(?:改期到|改到|移到|安排到)\s*(?:(\d{4})[年./-])?(\d{1,2})[月./-](\d{1,2})[日号]?/
const WORKFLOW_LABEL_SET_RE = /(?:统一|全部)?\s*(?:标签改为|改成|设为|修改标签为|换[成]?)\s*[「“"']?([\u4e00-\u9fa5A-Za-z0-9_-]{1,24})[」”"']?\s*(?:标签|分类)?$/
const WORKFLOW_LABEL_ADD_RE = /(?:统一|全部)?\s*(?:加上|添加|贴上|加个)\s*[「“"']?([\u4e00-\u9fa5A-Za-z0-9_-]{1,24})[」”"']?\s*(?:标签|分类)/
const WORKFLOW_PROJECT_RE = /(?:归入|加入|移入|移到|放到|共享到|移动到)\s*[「“"']?([\u4e00-\u9fa5A-Za-z0-9_\-\s]{1,40}?)[」”"']?\s*(?:项目)?$/
const WORKFLOW_REC_FOREVER_RE = /(?:改成|改为|设为|变为|取消结束|去掉结束|去除结束)\s*(?:一直|长期|永久|无限)\s*重复|取消(?:周期|重复)(?:限制|截止|结束)|去掉(?:重复|周期)(?:限制|截止|结束)/
const WORKFLOW_REC_CLEAR_RE = /(?:取消|关闭|清除|停止)\s*(?:全部|所有|这些)?\s*(?:重复|周期|循环)(?!限制|截止|结束)/
const WORKFLOW_REC_WEEKS_RE = /(?:改成|改为|设为|只?启用|持续|限制为|共)\s*([0-9一二两三四五六七八九十百]{1,4})\s*(?:个)?周/
const WORKFLOW_REC_UNTIL_RE = /(?:重复|周期|持续|启用)?(?:改到|改为|直到|截至|截止到?|至)\s*(\d{4})[年./-](\d{1,2})[月./-](\d{1,2})[日号]?/
const WORKFLOW_REC_BIWEEK_RE = /(?:改成|改为|设为)\s*(?:每两周|隔周|单周|双周)/
const WORKFLOW_REC_WEEKLY_RE = /(?:改成|改为|设为)\s*(?:每周|每星期)(?!.*(?:隔周|两周))/
const WORKFLOW_REM_CLEAR_RE = /(?:批量|统一|全部)?(?:关闭|取消|去掉)\s*(?:全部|所有|这些)?\s*(?:提醒|闹钟)/
const WORKFLOW_REM_SET_RE = /(?:(?:改成|改为|设为|加上|开启|设置|再加|追加|新增|增加)\s*(?:一条)?为?\s*)?(?:提前\s*([0-9一二两三四五六七八九十百]{1,4})\s*(分钟|分|小时|天)|(准时|到点))\s*的?\s*(紧急闹钟|强闹钟|闹钟|普通通知|通知|提醒)|(?:改成|改为|设为|加上|开启|再加|追加|新增)\s*(?:一条)?为?\s*(紧急闹钟|强闹钟|闹钟|普通通知)/

function parseCnPositiveInt(raw: string): number {
  const n = parseCnNumber(raw)
  return n && n > 0 ? n : 1
}

function buildContextTaskPool(opts: PlanCalendarAgentOptions, zone: string): Task[] {
  if (opts.selectedTasks.length > 0) return [...opts.selectedTasks].slice(0, 80)
  if (opts.selectedOnly) return []
  const today = logicalToday()
  const from = opts.selectedDays[0] ?? (opts.visibleFrom || today)
  const to = opts.selectedDays[opts.selectedDays.length - 1] ?? (opts.visibleTo || addDaysISO(today, 7))
  const cap = rangeProjectionCap(from, to)
  return opts.allTasks
    .filter((t) => {
      if (t.deleted_at || t.skipped || t.completed_at) return false
      const d = localDueOf(t.due, zone)?.date
      if (d && d >= from && d <= to) return true
      if (t.recurrence && !t.series_id && t.due) {
        return occurrencesInRange(t, opts.allTasks, today, from, to, zone, cap).projections.length > 0
      }
      return false
    })
    .sort((a, b) => (localDueOf(a.due, zone)?.date ?? '').localeCompare(localDueOf(b.due, zone)?.date ?? ''))
    .slice(0, 80)
}

function displayDateForSelectedWindow(
  task: Task,
  allTasks: readonly Task[],
  zone: string,
  selectedDays: readonly string[],
): string {
  const loc = localDueOf(task.due, zone)
  if (!loc) return '待安排'
  if (selectedDays.length > 0 && task.recurrence && !task.series_id && task.due) {
    const daySet = new Set(selectedDays)
    if (!daySet.has(loc.date)) {
      const from = selectedDays[0]
      const to = selectedDays[selectedDays.length - 1]
      const { projections } = occurrencesInRange(task, allTasks, logicalToday(), from, to, zone, rangeProjectionCap(from, to))
      const hit = projections.find((p) => daySet.has(p.date))
      if (hit) return loc.time ? `${hit.date} ${loc.time}` : hit.date
    }
  }
  return loc.time ? `${loc.date} ${loc.time}` : loc.date
}

function buildLocalPreparationReply(
  text: string,
  pool: readonly Task[],
  allTasks: readonly Task[],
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
    const due = displayDateForSelectedWindow(t, allTasks, zone, selectedDays)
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

async function loadPreviewExtras(tasks: readonly Task[]): Promise<WorkflowPreviewExtras> {
  const ids = tasks.map((t) => t.id)
  const [reminders, currentDeviceId, wsState] = await Promise.all([
    ids.length ? db.reminders.where('task_id').anyOf(ids).toArray() : Promise.resolve([] as Reminder[]),
    getDeviceId().catch(() => ''),
    readWorkspaceState().catch(() => null),
  ])
  const workspaceNames = new Map<string, string>()
  for (const w of wsState?.list ?? []) workspaceNames.set(w.id, w.name)
  return { reminders, currentDeviceId, workspaceNames }
}

function detectLocalWorkflowOps(
  s: string,
  pool: readonly Task[],
  allRefs: string[],
  opts: PlanCalendarAgentOptions,
  zone: string,
  today: string,
): { ops: CalendarAgentOp[]; ambiguousProjects?: Project[] } {
  let ops: CalendarAgentOp[] = []
  const projMatch = WORKFLOW_PROJECT_RE.exec(s)
  const setLblMatch = WORKFLOW_LABEL_SET_RE.exec(s)
  const addLblMatch = WORKFLOW_LABEL_ADD_RE.exec(s)
  const shiftMatch = WORKFLOW_SHIFT_RE.exec(s)
  const reschedMatch = WORKFLOW_RESCHEDULE_RE.exec(s)
  const recWeeksMatch = WORKFLOW_REC_WEEKS_RE.exec(s)
  const recUntilMatch = WORKFLOW_REC_UNTIL_RE.exec(s)
  const remSetMatch = WORKFLOW_REM_SET_RE.exec(s)

  // P1-10: Check FOREVER ("取消重复限制") BEFORE CLEAR ("取消重复") and general recurrence BEFORE labels!
  if (WORKFLOW_REC_FOREVER_RE.test(s)) {
    ops.push(
      ...pool
        .map((t, idx) => {
          const baseRule = t.recurrence || buildCanonicalRecurrence({ frequency: 'weekly', weekdays: [], endMode: 'forever', until: '', count: 8 }, localDueOf(t.due, zone)?.date)
          const next = baseRule ? rewriteRecurrenceEnd(baseRule, { mode: 'forever' }) : null
          return next ? { kind: 'set_recurrence' as const, targetRefs: [`t${idx + 1}`], recurrence: next } : null
        })
        .filter((x): x is NonNullable<typeof x> => !!x),
    )
  } else if (WORKFLOW_REC_CLEAR_RE.test(s)) {
    ops.push({ kind: 'set_recurrence', targetRefs: allRefs, clearRecurrence: true })
  } else if (recWeeksMatch) {
    const nWeeks = parseCnPositiveInt(recWeeksMatch[1])
    ops.push(
      ...pool
        .map((t, idx) => {
          const d = localDueOf(t.due, zone)?.date || today
          const until = endDateForWeeks(d, nWeeks)
          const baseRule = t.recurrence || buildCanonicalRecurrence({ frequency: 'weekly', weekdays: [], endMode: 'until', until, count: nWeeks }, d)
          const next = baseRule ? rewriteRecurrenceEnd(baseRule, { mode: 'until', until }) : null
          return next ? { kind: 'set_recurrence' as const, targetRefs: [`t${idx + 1}`], recurrence: next } : null
        })
        .filter((x): x is NonNullable<typeof x> => !!x),
    )
  } else if (recUntilMatch && /重复|周期|持续|启用|截止|直到/.test(s)) {
    const until = `${recUntilMatch[1]}-${recUntilMatch[2].padStart(2, '0')}-${recUntilMatch[3].padStart(2, '0')}`
    ops.push(
      ...pool
        .map((t, idx) => {
          const d = localDueOf(t.due, zone)?.date || today
          const baseRule = t.recurrence || buildCanonicalRecurrence({ frequency: 'weekly', weekdays: [], endMode: 'until', until, count: 8 }, d)
          const next = baseRule ? rewriteRecurrenceEnd(baseRule, { mode: 'until', until }) : null
          return next ? { kind: 'set_recurrence' as const, targetRefs: [`t${idx + 1}`], recurrence: next } : null
        })
        .filter((x): x is NonNullable<typeof x> => !!x),
    )
  } else if (WORKFLOW_REC_BIWEEK_RE.test(s) || WORKFLOW_REC_WEEKLY_RE.test(s)) {
    const interval: 1 | 2 = WORKFLOW_REC_BIWEEK_RE.test(s) ? 2 : 1
    ops.push(
      ...pool
        .map((t, idx) => {
          const d = localDueOf(t.due, zone)?.date || today
          const baseRule = t.recurrence || buildCanonicalRecurrence({ frequency: interval === 2 ? 'biweekly' : 'weekly', weekdays: [], endMode: 'forever', until: '', count: 8 }, d)
          const next = baseRule ? rewriteRecurrenceInterval(baseRule, interval, d) : null
          return next ? { kind: 'set_recurrence' as const, targetRefs: [`t${idx + 1}`], recurrence: next } : null
        })
        .filter((x): x is NonNullable<typeof x> => !!x),
    )
  } else {
    const localRec = extractLocalChineseRecurrence(s, today)
    if (localRec && /(?:改成|改为|设为|变为|调整为)/.test(s)) {
      ops.push({ kind: 'set_recurrence', targetRefs: allRefs, recurrence: localRec.recurrence })
    }
  }

  const reminderMode: ReminderMutationMode =
    /(?:再加|追加|新增|增加)/.test(s) ? 'add' : /(?:替换全部|清空全部|覆盖全部|全部清空)/.test(s) ? 'replace_all' : 'replace_matched'
  if (WORKFLOW_REM_CLEAR_RE.test(s)) {
    ops.push({ kind: 'set_reminder', targetRefs: allRefs, clearReminder: true, reminderMode })
  } else if (remSetMatch) {
    const num = remSetMatch[1] ? parseCnPositiveInt(remSetMatch[1]) : 0
    const unit = remSetMatch[2] ?? '分钟'
    const lead = unit === '小时' ? num * 60 : unit === '天' ? num * 1440 : num
    const urgent = /闹钟/.test(remSetMatch[4] ?? remSetMatch[5] ?? '')
    ops.push({ kind: 'set_reminder', targetRefs: allRefs, reminderMinutes: lead, urgent, reminderMode })
  }

  if (!ops.length) {
    if (WORKFLOW_DELETE_RE.test(s)) {
      ops = [{ kind: 'delete', targetRefs: allRefs }]
    } else if (WORKFLOW_WAITLIST_RE.test(s)) {
      ops = [{ kind: 'move_waitlist', targetRefs: allRefs, waitGroup: DEFAULT_WAIT_GROUP }]
    } else if (shiftMatch) {
      const sign = shiftMatch[1] === '提前' ? -1 : 1
      ops = [{ kind: 'shift_days', targetRefs: allRefs, shiftDays: sign * parseCnPositiveInt(shiftMatch[2]) }]
    } else if (reschedMatch) {
      const y = reschedMatch[1] ? Number(reschedMatch[1]) : Number(today.slice(0, 4))
      const m = String(Number(reschedMatch[2])).padStart(2, '0')
      const d = String(Number(reschedMatch[3])).padStart(2, '0')
      ops = [{ kind: 'reschedule', targetRefs: allRefs, due: `${y}-${m}-${d}` }]
    } else if (projMatch) {
      const rawProj = projMatch[1].trim()
      const writable = opts.projects.filter(
        (p) => !p.archived && !p.deleted_at && !isReusable(p) && canEditTask({ project_id: p.id }, opts.memberships),
      )
      const exact = writable.filter((p) => p.name.toLowerCase() === rawProj.toLowerCase())
      const hits = exact.length ? exact : writable.filter((p) => p.name.includes(rawProj) || rawProj.includes(p.name))
      if (hits.length === 1) {
        ops = [{ kind: 'set_project', targetRefs: allRefs, project: hits[0].name, projectId: hits[0].id }]
      } else if (hits.length > 1) {
        return { ops: [], ambiguousProjects: hits }
      }
    } else if (addLblMatch) {
      ops = [{ kind: 'add_labels', targetRefs: allRefs, labels: [addLblMatch[1].trim()] }]
    } else if (setLblMatch) {
      ops = [{ kind: 'set_labels', targetRefs: allRefs, labels: [setLblMatch[1].trim()] }]
    }
  }
  return { ops }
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
    const { ops, ambiguousProjects } = detectLocalWorkflowOps(s, pool, allRefs, opts, zone, logicalToday())
    if (ambiguousProjects?.length) {
      const extras = await loadPreviewExtras(pool)
      const choices = ambiguousProjects.map((p) => `「${formatProjectScopeLabel(p, opts.memberships, extras.workspaceNames)}」`).join('、')
      return {
        mode: 'answer',
        reply: `• 检测到多个同名可编辑项目：${choices}。为避免误移到错误的工作区或共享范围，请点击上方「归入项目」下拉菜单明确选择具体项目。`,
        source: 'local',
      }
    }
    if (ops.length) {
      const extras = await loadPreviewExtras(pool)
      const wf = buildWorkflowPreview(ops, refToTaskId, tasksById, opts.projects, opts.labels, opts.memberships, zone, extras)
      if (wf) return { mode: 'workflow', workflow: wf, source: 'local' }
    }
  }

  // 2. Check Q&A / preparation / weekly summary intent
  if (QUESTION_RE.test(s)) {
    return {
      mode: 'answer',
      reply: buildLocalPreparationReply(s, pool, opts.allTasks, opts.places, opts.projects, zone, opts.selectedDays),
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

interface ServerAgentResponse {
  mode: 'workflow' | 'answer' | 'create' | 'clarify' | 'draft_reminder'
  reminderMinutes?: number
  clearReminder?: boolean
  defaultReminder?: boolean
  effort?: string
  reply?: string
  clarify?: { question: string; suggestedDays?: string[]; draftTitle?: string; actions?: ClarifyAction[]; quickReplies?: string[] }
  operations?: CalendarAgentOp[]
  creates?: Array<CaptureTask & { location?: string }>
  followUp?: string
  requiredIndices?: number[]
  quickReplies?: string[]
}

function calendarSharing(opts: PlanCalendarAgentOptions, mode: IntakeMode, zone: string) {
  const selectedOnly = !!opts.selectedOnly
  const share = mode !== 'quick' && opts.shareCandidates === true
  const shareLocation = share && opts.autoLocation && !opts.omitNotesAndLocation
  const shareNotes = share && mode === 'check' && !opts.omitNotesAndLocation
  const selected = opts.selectedTasks.length > 0
  const selectedDay = opts.selectedDays[0] ?? (share && selected ? localDueOf(opts.selectedTasks[0].due, zone)?.date : undefined)
  const day = targetDay(opts.text, selectedDay, zone)
  const range = planningRange(day, opts.text)
  const limit = mode === 'plan' ? 12 : 5
  let pool: Task[] = []
  if (share && (!selectedOnly || selected)) {
    if (selected && mode === 'check') pool = opts.selectedTasks.filter(visibleForPlanning).slice(0, limit)
    else {
      const ids = selected ? new Set(opts.selectedTasks.map(t => t.id)) : undefined
      // Keep occurrence records for correct projection, but never disclose an
      // exception unless the user included that record in the selection too.
      const existing = ids ? [...opts.selectedTasks, ...opts.allTasks.filter(t => !ids.has(t.id) && t.series_id && ids.has(t.series_id))] : opts.allTasks
      pool = selectPlanningTasks(existing, day, zone, opts.text).filter(t => !ids || ids.has(t.id)).slice(0, limit)
    }
  }
  const places = new Map(shareLocation ? opts.places.map(p => [p.id, p]) : [])
  const refToTaskId = new Map(pool.map((t, i) => [`t${i + 1}`, t.id]))
  const refs = new Map([...refToTaskId].map(([ref, id]) => [id, ref]))
  const tasks = pool.map(t => {
    const loc = shareLocation ? shownLocation(t, places) : null
    const location = loc && !loc.encrypted ? plain(loc.name || loc.address).slice(0, 120) : ''
    const local = localDueOf(t.due, zone)
    const due = local ? local.date + (local.time ? `T${local.time}` : '') : ''
    const notes = shareNotes ? plain(t.description).slice(0, 240) : ''
    const fixedDate = !!readScheduleLink(t).fixed
    const blockedByRefs = (t.blocked_by ?? []).flatMap(id => refs.has(id) ? [refs.get(id)!] : [])
    return {
      ref: refs.get(t.id)!, title: plain(t.title).slice(0, 200),
      ...(due ? { due } : {}),
      ...(t.deadline ? { deadline: t.deadline } : {}),
      ...(t.estimate_minutes ? { durationMinutes: t.estimate_minutes } : {}),
      ...(t.priority ? { priority: t.priority } : {}),
      ...(blockedByRefs.length ? { blockedByRefs } : {}),
      ...(fixedDate ? { fixedDate } : {}),
      ...(t.recurrence ? { recurrence: t.recurrence.slice(0, 200) } : {}),
      ...(location ? { location } : {}),
      ...(notes ? { notes } : {}),
      ...(t.recurrence && !t.series_id ? { recurring: true } : {}),
      ...(t.project_id && opts.memberships.has(t.project_id) ? { shared: true } : {}),
      ...(!canEditTask(t, opts.memberships) || (mode === 'plan' && (fixedDate || t.recurrence)) ? { readOnly: true } : {}),
    }
  })
  const library = share && !selectedOnly && mode === 'check'
  const writableProjects = library && /项目|归入|移入|移动到|共享到|放到/.test(opts.text) ? opts.projects
    .filter(p => !p.archived && !p.deleted_at && !isReusable(p) && plain(p.name) && canEditTask({ project_id: p.id }, opts.memberships))
    .slice(0, 32).map(p => ({ name: p.name.slice(0, 64), ...(opts.memberships.has(p.id) ? { shared: true } : {}) })) : []
  const categories = library && /分类|标签/.test(opts.text)
    ? [...new Set(opts.labels.map(l => plain(l.name)).filter(c => c && c.length <= 48))].slice(0, 32) : []
  const selectedDays = mode === 'plan' ? opts.selectedDays.filter(d => d >= range.from && d <= range.to) : opts.selectedDays.slice(0, 45)
  const payload = {
    resultVersion: 2, mode, consent: true, text: opts.text.trim(), zone, connection: opts.connection,
    ...(opts.pendingReminders ? { pendingDraftCount: opts.pendingReminders.drafts.length } : {}),
    sourceProvided: !!opts.sourceProvided, selectedOnly, shareCandidates: share, shareLocation, shareNotes,
    ...(selectedDays.length ? { selectedDays } : {}),
    ...(share && (mode === 'plan' || !selected) ? { viewFrom: range.from, viewTo: range.to } : {}),
    ...(opts.images?.length ? { images: opts.images } : {}),
    ...(tasks.length ? { tasks } : {}),
    ...(writableProjects.length ? { writableProjects } : {}),
    ...(categories.length ? { categories } : {}),
    ...(opts.autoLocation ? { autoLocation: true } : {}),
  }
  const disclosure = [
    opts.pendingReminders ? `待确认草稿数量 ${opts.pendingReminders.drafts.length}` : '',
    opts.images?.length ? `图片 ${opts.images.length} 张` : '',
    tasks.length ? `${selected ? '已选日程' : '候选日程'} ${tasks.length} 条` : '未发送已有日程',
    tasks.some(t => t.location) ? '地点标签' : '', tasks.some(t => t.notes) ? '备注' : '',
    writableProjects.length ? '可编辑项目名' : '', categories.length ? '分类' : '',
    payload.viewFrom ? (range.from === range.to ? range.from : `${range.from} 至 ${range.to}`) : '',
    selected && opts.selectedTasks.length > tasks.length && share ? '仅核对以上范围' : '',
  ].filter(Boolean).join(' · ')
  return { payload, pool, refToTaskId, disclosure }
}

function calendarQuickReplies(replies?: string[]): string[] {
  return [...new Set((Array.isArray(replies) ? replies : []).map(v => plain(v).slice(0, 32)).filter(Boolean))].slice(0, 4)
}

function calendarDrafts(
  res: ServerAgentResponse, opts: PlanCalendarAgentOptions, zone: string, payload: ReturnType<typeof calendarSharing>['payload'],
): CalendarAgentOutcome | undefined {
  if (!Array.isArray(res.creates) || !res.creates.length || res.creates.length > 60) return
  const singleDay = opts.selectedDays.length === 1 ? opts.selectedDays[0] : undefined
  const today = logicalToday()
  let question = plain(res.followUp).slice(0, 220)
  const questionSource = question ? 'ai' as const : 'local' as const
  const required = res.requiredIndices ?? []
  const count = res.creates.length
  if (!Array.isArray(required) || required.some(i => !question || !Number.isInteger(i) || i < 0 || i >= count)) return
  const drafts: CaptureTask[] = []
  for (const [i, c] of res.creates.entries()) {
    if (!plain(c?.title) || (c.due && !captureDue(c.due, zone))) return
    const matched = c.targetProject && payload.writableProjects?.some(p => p.name === c.targetProject)
      ? resolveWritableProjectTarget({ kind: 'set_project', targetRefs: [], project: c.targetProject }, opts.projects, opts.memberships) : {}
    if (matched.ambiguous) return { mode: 'answer', reply: '有多个同名项目，请指定要归入的项目。', source: 'ai', failed: true }
    const project = matched.match
    const savedPlaces = payload.shareLocation && !payload.selectedOnly && payload.mode === 'check' ? opts.locationContext.savedPlaces : []
    const fallback = opts.autoLocation && !c.location ? extractLocalLocation(c.title, savedPlaces) : null
    const locationQuery = opts.autoLocation ? plain(c.location) || fallback?.location || '' : ''
    const locationHint = opts.autoLocation ? plain(c.locationHint) || fallback?.locationHint || '' : ''
    const rec = c.recurrence?.trim() ? parseRule(c.recurrence.trim()) : null
    if (rec && !rec.ok) return
    const due = c.due || (rec?.ok ? firstOccurrence(rec.rule, today) : '') || singleDay || ''
    const ambiguousDay = !due && opts.selectedDays.length > 1
    if (ambiguousDay && !question) question = '当前选中了多天，请补充未排期事项的日期。'
    const reminder = c.reminderMinutes ?? null
    if (reminder !== null && (!Number.isInteger(reminder) || reminder < 0 || reminder > 525600)) return
    if (c.durationMinutes !== undefined && (!Number.isInteger(c.durationMinutes) || c.durationMinutes < 1 || c.durationMinutes > 10080)) return
    drafts.push({
      title: c.title.trim(), notes: plain(c.notes), project: payload.categories?.includes(c.project) ? c.project : '', due, zone,
      ...(project ? { projectId: project.id, shared: opts.memberships.has(project.id) } : {}),
      ...(c.durationMinutes ? { durationMinutes: c.durationMinutes } : {}),
      ...(required.includes(i) || ambiguousDay ? { needsAnswer: true } : {}),
      ...(rec?.ok ? { recurrence: rec.canonical } : {}),
      ...(rec?.ok && (c.weekParity === 'all' || c.weekParity === 'odd' || c.weekParity === 'even') ? { weekParity: c.weekParity } : {}),
      reminderMinutes: due ? reminder : null, urgent: !!due && reminder !== null && !!c.urgent,
      ...(locationQuery ? { locationQuery, ...(locationHint ? { locationHint } : {}), locationState: 'pending' as const } : {}),
    })
  }
  return { mode: 'create', drafts, source: 'ai', ...(question ? { question, questionSource, quickReplies: questionSource === 'ai' ? calendarQuickReplies(res.quickReplies) : [] } : {}) }
}

async function calendarResponse(
  res: ServerAgentResponse,
  opts: PlanCalendarAgentOptions,
  zone: string,
  context: ReturnType<typeof calendarSharing>,
): Promise<CalendarAgentOutcome | undefined> {
  if (res.mode === 'draft_reminder') {
    const pending = opts.pendingReminders
    if (!pending?.drafts.length || res.creates?.length || res.operations?.length || res.clarify) return
    const { reminderMinutes: n, clearReminder, defaultReminder } = res
    if (Number(n !== undefined) + Number(clearReminder === true) + Number(defaultReminder === true) !== 1) return
    if (n !== undefined && (!Number.isInteger(n) || n < 0 || n > 40320)) return
    const lead = defaultReminder === true ? pending.defaultMinutes : n ?? null
    const drafts = pending.drafts.map(t => ({ ...t, reminderAt: undefined, reminderMinutes: lead, urgent: lead !== null && t.urgent }))
    return { mode: 'create', source: 'ai', drafts }
  }
  if (res.mode === 'answer' && plain(res.reply)) return { mode: 'answer', reply: plain(res.reply), source: 'ai' }
  if (res.mode === 'clarify' && res.clarify && plain(res.clarify.question) && validActions(res.clarify.actions)) {
    const q = res.clarify
    return {
      mode: 'clarify', question: q.question.trim().slice(0, 240), actions: q.actions, quickReplies: calendarQuickReplies(q.quickReplies),
      suggestedDays: q.suggestedDays?.filter(d => /^\d{4}-\d\d-\d\d$/.test(d) && addDaysISO(d, 0) === d).slice(0, 14) ?? [],
      draftTitle: plain(q.draftTitle) || opts.text.trim(), rawInput: opts.text.trim(), source: 'ai',
    }
  }
  if (res.mode === 'create') return calendarDrafts(res, opts, zone, context.payload)
  if (res.mode !== 'workflow' || !Array.isArray(res.operations) || !res.operations.length || !context.pool.length) return
  const { pool, refToTaskId, payload } = context
  if (opts.selectedTasks.length > pool.length) {
    return { mode: 'answer', source: 'ai', failed: true, reply: '本次核对未覆盖所有选中事项，请缩小范围后再修改。' }
  }
  const tasksById = new Map(opts.allTasks.map(t => [t.id, t]))
  const allowed = new Set(payload.tasks?.filter(t => !t.readOnly).map(t => t.ref))
  for (const op of res.operations) {
    if (!Array.isArray(op?.targetRefs) || !op.targetRefs.length || op.targetRefs.some(r => !allowed.has(r)) || op.projectId) return
    if (op.kind === 'set_project' && !op.clearProject) {
      if (!payload.writableProjects?.some(p => p.name === op.project)) return
      const r = resolveWritableProjectTarget(op, opts.projects, opts.memberships)
      if (r.ambiguous?.length) {
        const extras = await loadPreviewExtras(pool)
        opts.signal?.throwIfAborted()
        const choices = r.ambiguous.map(p => `「${formatProjectScopeLabel(p, opts.memberships, extras.workspaceNames)}」`).join('、')
        return { mode: 'answer', reply: `检测到多个同名可编辑项目 ${choices}。请在「归入项目」菜单中选择。`, source: 'ai' }
      }
    }
  }
  const extras = await loadPreviewExtras(pool)
  opts.signal?.throwIfAborted()
  const wf = buildWorkflowPreview(res.operations, refToTaskId, tasksById, opts.projects, opts.labels, opts.memberships, zone, extras)
  if (wf) return { mode: 'workflow', workflow: wf, source: 'ai' }
}

export async function planCalendarAgentRequest(opts: PlanCalendarAgentOptions): Promise<CalendarAgentOutcome> {
  opts.signal?.throwIfAborted()
  const zone = opts.zone ?? viewerZone()
  const text = opts.text.trim()
  const hasImages = !!opts.images?.length
  const requestMode = intakeMode(opts.modeChoice ?? 'auto', text, opts.selectedTasks.length > 0)
  const local = { requestMode, disclosure: '仅在本机处理' }
  const enc = encryptionSnapshot()
  const encrypted = enc.enabled || enc.migration || enc.recordMissing
  if (!opts.useAI || encrypted) {
    const missing = missingMaterial(text, hasImages || opts.sourceProvided)
    if (missing?.question) {
      return { ...local, mode: 'clarify', source: 'local', question: missing.question, actions: missing.actions,
        suggestedDays: [], rawInput: text, draftTitle: '' }
    }
    if (hasImages) return { ...local, mode: 'answer', source: 'local', failed: true,
      reply: encrypted ? '加密账户无法向模型发送图片。' : '请先连接支持识图的流星 API 模型并开启 AI 整理。' }
    const localOptions = opts.modeChoice === 'quick' ? { ...opts, selectedTasks: [], allTasks: [], selectedOnly: true } : opts
    return { ...local, ...await runLocalCalendarAgent(localOptions) }
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ...local, mode: 'answer', source: 'ai', failed: true, reply: '当前离线，输入已保留。请联网后再试。' }
  }
  if (text.length > 2000) return { ...local, mode: 'answer', source: 'ai', failed: true, reply: '输入超过 2000 字，请分批处理。' }
  const context = calendarSharing(opts, requestMode, zone)
  const { viewFrom, viewTo } = context.payload
  const hints = requestMode === 'plan' && !opts.omitMemory && !opts.selectedOnly && !opts.selectedTasks.length && opts.shareCandidates && viewFrom && viewTo
    ? await planningHints(text, { from: viewFrom, to: viewTo }) : []
  opts.signal?.throwIfAborted()
  const disclosure = context.disclosure + (hints.length ? ' · 日程记忆 ' + hints.length + ' 条（' + hints.map(memoryLabel).join('、') + '）' : '')
  const meta = { requestMode, disclosure }
  try {
    const res = await submitAndPollMeteorJob<ServerAgentResponse>({
      jobsPath: '/api/meteor/calendar-agent/jobs', syncPath: '/api/meteor/calendar-agent', payload: hints.length ? { ...context.payload, shareMemory: true, scheduleHints: hints } : context.payload,
      syncTimeoutMs: hasImages ? 105_000 : 55_000, signal: opts.signal, onJobId: opts.onJobId, onPhase: opts.onPhase,
    })
    opts.signal?.throwIfAborted()
    const result = await calendarResponse(res, opts, zone, context)
    if (result) return { ...result, ...meta, effort: res.effort }
  } catch (err) {
    opts.signal?.throwIfAborted()
    const failure = classifyCaptureFailure(err, hasImages, false)
    return { ...meta, mode: 'answer', source: 'ai', failed: true, failureReason: failure.reason, reply: failure.warning!, imagesUnsupported: failure.imagesUnsupported }
  }
  return { ...meta, mode: 'answer', source: 'ai', failed: true, reply: 'AI 未返回可用的日程或问题，输入已保留。' }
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
  extras?: WorkflowPreviewExtras,
): CalendarWorkflowPreview | null {
  if (!selectedTasks.length) return null
  const refToTaskId = new Map<string, string>()
  const refs: string[] = []
  selectedTasks.slice(0, 80).forEach((t, i) => {
    const ref = `t${i + 1}`
    refToTaskId.set(ref, t.id)
    refs.push(ref)
  })
  let op: CalendarAgentOp
  if (kind === 'set_project') {
    if (!param) {
      op = { kind: 'set_project', targetRefs: refs, clearProject: true }
    } else {
      const byId = projects.find((p) => p.id === param)
      op = byId
        ? { kind: 'set_project', targetRefs: refs, projectId: byId.id, project: byId.name }
        : { kind: 'set_project', targetRefs: refs, project: param }
    }
  } else if (kind === 'set_labels') {
    op = { kind: 'set_labels', targetRefs: refs, labels: param ? [param] : [] }
  } else if (kind === 'shift_plus_1') {
    op = { kind: 'shift_days', targetRefs: refs, shiftDays: 1 }
  } else {
    op = { kind: 'move_waitlist', targetRefs: refs, waitGroup: DEFAULT_WAIT_GROUP }
  }
  const tasksById = new Map(allTasks.map((t) => [t.id, t]))
  return buildWorkflowPreview([op], refToTaskId, tasksById, projects, labels, memberships, zone, extras)
}
