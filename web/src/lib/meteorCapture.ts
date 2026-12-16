// Chinese capture writes the same records as Quick Add. A category is a personal
// label, never a project: a model must not choose who gets to see these tasks.
import type { CaptureTask } from '../meteor/parse'
import { db } from './db'
import { isReusable } from './reusable'
import { assignableIn, canEditTask, currentUserId, membershipMap } from './sharing'
import { Partition, projectsIn, readWorkspaceState, workspaceIdFor } from './workspaces'
import { addDaysISO, isKnownZone } from './dates'
import { MAX_DEFAULT_OFFSET } from './defaultReminder'
import { readJSON, writeJSON } from './deviceStorage'
import { uuid } from './ids'
import { labelKey, LABEL_PALETTE } from './labels'
import { planNewTasks, type Change, type NewTaskInput } from './ops'
import type { Due } from './types'
import { applyBatch } from './undo'
import { preferredPlacement } from './userPrefs'

const CAPTURE_ZONE = 'Asia/Shanghai'

export interface CapturePrefs {
  autoClassify: boolean
  defaultMinutes: number | null
  defaultUrgent: boolean
}

const defaults: CapturePrefs = { autoClassify: true, defaultMinutes: 10, defaultUrgent: false }
const prefsKey = (user: string) => 'ot.meteorCapture.' + user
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

export function captureError(t: CaptureTask): string {
  if (!t.title.trim()) return '请填写事项名称。'
  if (t.due && !captureDue(t.due, t.zone)) return '请检查日期、时间和时区。'
  if (t.deadline && (t.deadline.length !== 10 || !captureDue(t.deadline))) return '请检查截止日期。'
  if (t.assigneeId && !t.projectId) return '请先选择共享项目。'
  if (t.project.trim().length > 48) return '分类名称最多 48 个字符。'
  if (!validOffset(t.reminderMinutes)) return '提醒需提前 0 至 525600 个整分钟。'
  if (t.reminderMinutes !== null && !t.due) return '请选择日期，或取消提醒。'
  return ''
}

export class DestinationChanged extends Error {}

/** Recheck the visible destination immediately before the batch. Archived,
 * transferred or newly shared projects require another explicit review. */
async function verifyDestinations(tasks: readonly CaptureTask[], expectedScope?: string) {
  if (!expectedScope && !tasks.some(t => t.projectId || t.assigneeId)) return
  const state = await readWorkspaceState()
  const me = await currentUserId()
  if (expectedScope && JSON.stringify([me, state.current, !!state.all]) !== expectedScope) throw new DestinationChanged()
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

/** Plan label creation before applying one undoable, offline-capable batch. */
export async function saveCapture(tasks: readonly CaptureTask[], expectedScope?: string) {
  if (!tasks.length || tasks.some((t) => captureError(t))) throw new Error('请先检查每条事项。')
  const labels: Change[] = []
  // In All workspaces two different personal labels may share a name. Match
  // within the actual destination, including a nested project's root.
  const state = await readWorkspaceState()
  const partition = new Partition(state.defaultId, state.list.map(w => w.id),
    tasks.some(t => t.projectId) ? await db.projects.toArray() : [])
  const keyFor = (id: string, name: string) => JSON.stringify([id, labelKey(name)])
  const cache = new Map<string, string>()
  if (tasks.some(t => t.project)) for (const label of await db.labels.toArray()) {
    if (!label.deleted_at) cache.set(keyFor(partition.own(label.workspace_id), label.name), label.id)
  }
  const now = Date.now()
  function labelIds(task: CaptureTask) {
    const name = task.project.trim()
    if (!name) return []
    const space = task.projectId ? partition.project(task.projectId) : state.current
    const key = keyFor(space, name)
    let id = cache.get(key)
    if (!id) {
      id = uuid()
      const workspaceId = workspaceIdFor(space, state.list)
      const color = LABEL_PALETTE[labels.length % LABEL_PALETTE.length]
      labels.push({ entity: 'label', entityId: id, patch: {
        name, color, created_at: now, position: now + labels.length, deleted_at: null, ...(workspaceId ? { workspace_id: workspaceId } : {}),
      } })
    }
    cache.set(key, id)
    return [id]
  }
  const inputs: NewTaskInput[] = []
  for (const t of tasks) {
    inputs.push({
      title: t.title.trim(), description: t.notes.trim(), due: captureDue(t.due, t.zone),
      deadline: t.deadline || null, project_id: t.projectId || null, assignee_id: t.assigneeId || null,
      labels: labelIds(t),
      reminders: t.reminderMinutes === null ? [] : [{ kind: 'offset', minutes: -t.reminderMinutes || 0 }],
    })
  }
  const { ids, changes } = await planNewTasks(inputs, await preferredPlacement())
  await verifyDestinations(tasks, expectedScope)
  const urgent = new Set(ids.filter((_, i) => tasks[i].urgent && tasks[i].reminderMinutes !== null))
  for (const c of changes) {
    if (c.entity === 'reminder' && urgent.has(String(c.patch.task_id))) c.patch.urgent = true
  }
  const label = '已添加 ' + tasks.length + ' 条事项'
  const entry = await applyBatch([...labels, ...changes].map((c) => ({ ...c, create: true })), {
    source: 'bulk', label, remindersReviewed: true,
  })
  return { ids, label, undoId: entry?.id ?? null }
}
