// R38: provisional choices stay in this device's account database, never in
// a synced entity. A saved edit is only evidence while its source still agrees.
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect } from 'react'
import type { CaptureTask } from '../meteor/parse'
import { dueToInstant, logicalDay } from './dates'
import { db, getMeta, localEpoch, setMeta } from './db'
import { encryptionSnapshot, useEncryption } from './e2ee'
import { learningActivity } from './meteorActivity'
import { resolveCaptureReminder } from './meteorCapture'
import type { ReviewedDraft } from './meteorMatch'
import { memoryStatus, readScheduleMemories } from './meteorMemory'
import { currentUserId, membershipMap, useCurrentUserId } from './sharing'
import { useMinuteNow } from './timeEntries'
import type { Clock, Reminder, RowEncryption, Task } from './types'
import { Partition, readWorkspaceState } from './workspaces'

export interface LearningSuggestion {
  id: string
  kind: 'duration' | 'reminder'
  activity: string
  minutes: number
  matches: number
  total: number
}

type Kind = LearningSuggestion['kind']
type Choice = { taskId: string; duration?: number; lead?: number; fireAt?: number }
type Evidence = {
  taskId: string; space: string; kind: Kind; activity: string; minutes: number
  at: number; day: string; version: string
}
type State = { enabled: boolean; rows: Evidence[] }
const DAY = 86_400_000
const MAX_ROWS = 160
const key = (user: string) => 'meteor.learning.v1.' + user

function protectedAccount(enc = encryptionSnapshot()): boolean {
  return enc.enabled || enc.recordMissing || !!enc.migration || enc.updateRequired
}

// Sync annotates even an unencrypted row: 'p' means plaintext. Reject any
// ciphertext, undecryptable residue or newer encryption envelope.
function protectedRow(row: { id: string; _e2ee?: RowEncryption }): boolean {
  const enc = row._e2ee
  return !!enc && (Object.values(enc.wire ?? {}).some(kind => kind !== 'p') ||
    Object.keys(enc.raw ?? {}).length > 0 || Object.keys(enc.v2 ?? {}).length > 0)
}

async function readState(user: string): Promise<State> {
  const saved = await getMeta<State | null>(key(user), null)
  if (!saved) return { enabled: true, rows: [] }
  return {
    enabled: saved.enabled === true,
    rows: Array.isArray(saved.rows) ? saved.rows.slice(-MAX_ROWS).filter(r => r && typeof r.taskId === 'string') : [],
  }
}

async function spaceOf(user: string) {
  const state = await readWorkspaceState()
  if (state.all) return null
  const space = state.list.find(w => w.id === state.current)
  if (space && (space.ownerId !== user || (await db.workspaceMembers.where('workspaceId').equals(space.id).toArray()).some(m => m.userId !== user))) return null
  return state
}

// Inspect the few referenced rows, never a calendar scan. Field clocks
// invalidate a choice even when Undo is followed by a redo to the same value.
function version(clock: Clock, field: string): string {
  const c = clock[field]
  return c ? JSON.stringify([c.ts, c.device]) : ''
}

function reminderLead(task: Task, rows: Reminder[]) {
  const active = rows.filter(r => !r.deleted_at && r.task_id === task.id && (r.kind === 'absolute' || r.kind === 'relative'))
  const r = active[0]
  if (!task.due?.time || active.length !== 1 || r.only_device || protectedRow(r)) return null
  const relative = r.kind === 'relative'
  const minutes = relative ? -(r.offset_minutes ?? 0) : (dueToInstant(task.due) - (r.fire_at ?? 0)) / 60_000
  const stamp = version(r._clock, relative ? 'offset_minutes' : 'fire_at')
  if (!stamp || !Number.isInteger(minutes) || minutes < 1 || minutes > 180) return null
  return { id: r.id, clock: r._clock, minutes, fireAt: r.fire_at, version: JSON.stringify([r.id, stamp, relative ? '' : version(task._clock, 'due')]) }
}

async function inspect(user: string, state: State, edits: Choice[], now: number, undoId?: string) {
  const ws = await spaceOf(user)
  const settled = new Set((await readScheduleMemories())
    .filter(r => memoryStatus(r) !== 'expired')
    .map(r => r.kind + ':' + r.activity))
  const recent = state.rows.filter(r => r.at > now - 42 * DAY && r.at <= now && !settled.has(r.kind + ':' + r.activity))
  if (!ws) return { rows: recent, here: [] }
  const others = recent.filter(r => r.space !== ws.current)
  const here = recent.filter(r => r.space === ws.current)
  if (!edits.length && !here.length) return { rows: others, here: [] }
  const ids = [...new Set([...here, ...edits].map(r => r.taskId))]
  const reminderIds = [...here.filter(r => r.kind === 'reminder'), ...edits.filter(e => e.fireAt != null || e.lead != null)].map(r => r.taskId)
  const [tasks, reminders] = await Promise.all([
    db.tasks.bulkGet(ids),
    reminderIds.length ? db.reminders.where('task_id').anyOf(reminderIds).toArray() : [],
  ])
  const hasProjects = tasks.some(t => !!t?.project_id)
  const projects = hasProjects ? await db.projects.toArray() : []
  const memberships = hasProjects ? await membershipMap() : new Map()
  const projectMap = new Map(projects.map(p => [p.id, p]))
  const partition = new Partition(ws.defaultId, ws.list.map(w => w.id), projects)
  const receipt = undoId ? await db.assistantUndo.get(undoId) : undefined
  // New rows undo by deletion, so their receipt records the creation rather
  // than each initial field. Automatic follow-up reminders are never choices.
  const wrote = (id: string, field: string, clock: Clock) => !undoId || !!(receipt && !receipt.undone_at && (
    receipt.inverse.some(c => c.entityId === id && c.created && !c.followUp) ||
    receipt.clocks.some(c => c.entityId === id && c.field === field &&
      version(clock, field) === JSON.stringify([c.ts, c.device]))))
  const observed: Evidence[] = []
  for (const task of tasks) {
    if (!task || task.deleted_at || task.parent_id || task.recurrence || task.series_id || task.assignee_id || protectedRow(task)) continue
    if (partition.taskRow(task) !== ws.current) continue
    let project = task.project_id
    const visited = new Set<string>()
    while (project && !visited.has(project)) {
      const p = projectMap.get(project)
      if (!p || p.deleted_at || memberships.has(project) || protectedRow(p)) break
      visited.add(project)
      project = p.parent_id
    }
    if (project) continue
    const activity = learningActivity(task.title)
    if (!activity) continue
    const edit = edits.find(e => e.taskId === task.id)
    const retain = (kind: Kind, minutes: number, stamp: string, changed: boolean) => {
      if (!stamp || settled.has(kind + ':' + activity)) return
      if (changed) {
        observed.push({ taskId: task.id, space: ws.current, kind, activity, minutes, version: stamp, at: now, day: logicalDay(now) })
        return
      }
      const prev = here.find(r => r.taskId === task.id && r.kind === kind)
      if (prev && prev.version === stamp && prev.activity === activity && prev.minutes === minutes) observed.push(prev)
    }
    const min = task.estimate_minutes
    if (min && Number.isInteger(min) && min >= 5 && min <= 480) {
      retain('duration', min, version(task._clock, 'estimate_minutes'), edit?.duration === min && wrote(task.id, 'estimate_minutes', task._clock))
    }
    const lead = reminderLead(task, reminders)
    if (lead) retain('reminder', lead.minutes, lead.version,
      (edit?.lead === lead.minutes || (edit?.fireAt != null && edit.fireAt === lead.fireAt)) && wrote(lead.id, 'fire_at', lead.clock))
  }
  const rows = [...others, ...observed].sort((a, b) => a.at - b.at).slice(-MAX_ROWS)
  return { rows, here: observed }
}

function suggestions(rows: Evidence[], now: number): LearningSuggestion[] {
  const groups = new Map<string, Evidence[]>()
  for (const row of rows) {
    const k = row.kind + ':' + row.activity
    const group = groups.get(k) ?? []
    group.push(row)
    groups.set(k, group)
  }
  const result: LearningSuggestion[] = []
  for (const [k, group] of groups) {
    if (group.length < 3) continue
    const { kind, activity } = group[0]
    const ordered = group.map(r => r.minutes).sort((a, b) => a - b)
    const minutes = Math.round((ordered[Math.floor((ordered.length - 1) / 2)] + ordered[Math.floor(ordered.length / 2)]) / 2)
    const tolerance = kind === 'duration' ? Math.min(5, Math.floor(minutes * .1)) : 0
    const matches = group.filter(r => Math.abs(r.minutes - minutes) <= tolerance)
    if (matches.length * 4 < group.length * 3 || new Set(matches.map(r => r.day)).size < 3) continue
    const latest = Math.max(...matches.map(r => r.at))
    if (latest <= now - 30 * DAY) continue
    result.push({ id: k + ':' + latest, kind, activity, minutes, matches: matches.length, total: group.length })
  }
  return result
}

// Serialize read/modify/write across tabs. Local feedback must never make a
// successful task save look failed (blocked storage, sign-out or schema change).
async function change(apply: (state: State, user: string) => Promise<State | null>) {
  const epoch = localEpoch()
  try {
    await db.transaction('rw', [db.meta, db.workspaces, db.workspaceMembers, db.userPrefs, db.tasks, db.reminders,
      db.projects, db.memberships, db.meteorMemories, db.assistantUndo], async () => {
      const user = await currentUserId()
      if (!user || epoch !== localEpoch()) return
      const next = await apply(await readState(user), user)
      if (next && epoch === localEpoch()) await setMeta(key(user), protectedAccount() ? { ...next, rows: [] } : next)
    })
  } catch { /* optional, device-only feedback */ }
}

export async function learnSavedEdits(edits: Choice[], undoId?: string): Promise<void> {
  if (!edits.length || protectedAccount()) return
  await change(async (state, user) => {
    if (!state.enabled) return null
    const { rows } = await inspect(user, state, edits, Date.now(), undoId)
    return { ...state, rows }
  })
}

export function useLearningEnabled(): boolean {
  const enc = useEncryption()
  const user = useCurrentUserId()
  const setting = useLiveQuery(async () => user ? { user, enabled: (await readState(user)).enabled } : null, [user])
  return !!user && setting?.user === user && setting.enabled && !protectedAccount(enc)
}

export function setLearningEnabled(on: boolean): void {
  void change(async state => ({ enabled: on, rows: on ? state.rows : [] }))
}

export function dismissLearningSuggestion(s: LearningSuggestion): void {
  void change(async (state, user) => {
    const ws = await spaceOf(user)
    if (!ws) return null
    return { ...state, rows: state.rows.filter(r => r.space !== ws.current || r.kind !== s.kind || r.activity !== s.activity) }
  })
}

export function useLearningSuggestions(): LearningSuggestion[] {
  const user = useCurrentUserId()
  const blocked = protectedAccount(useEncryption())
  const today = logicalDay(useMinuteNow(!!user && !blocked))
  const snapshot = useLiveQuery(async () => {
    if (!user || (await currentUserId()) !== user) return null
    const state = await readState(user)
    if (blocked || !state.enabled) return { user, list: [], prune: state.rows.length > 0 }
    if (!state.rows.length) return null
    const now = Date.now()
    const { rows, here } = await inspect(user, state, [], now)
    return { user, list: suggestions(here, now), prune: rows.length < state.rows.length }
  }, [user, blocked, today])
  useEffect(() => {
    if (snapshot?.prune && snapshot.user === user) void change(async (state, owner) => {
      if (owner !== user) return null
      const rows = state.enabled && !protectedAccount() ? (await inspect(owner, state, [], Date.now())).rows : []
      return rows.length < state.rows.length ? { ...state, rows } : null
    })
  }, [snapshot, user])
  return user && !blocked && snapshot?.user === user ? snapshot.list : []
}

// Track only numeric/timing deltas on the user's edited object. New model
// rounds, restored drafts and copies cannot inherit this non-serializable mark.
const manual = new WeakMap<CaptureTask, { duration?: number; reminder: number | null; epoch: number }>()
export function markLearningEdit(before: CaptureTask, next: CaptureTask): void {
  if (next === before || before.shared || next.shared || before.recurrence || next.recurrence || protectedAccount()) return
  const initial = { ...(manual.get(before) ?? {
    duration: before.durationMinutes, reminder: resolveCaptureReminder(before).ms, epoch: localEpoch(),
  }) }
  // Changing the due time can move an existing reminder automatically.
  if (before.due !== next.due || before.zone !== next.zone) initial.reminder = resolveCaptureReminder(next).ms
  manual.set(next, initial)
}

export async function learnSavedDrafts(reviewed: readonly ReviewedDraft[], ids: readonly string[], undoId?: string | null): Promise<void> {
  // applyCapturePlan assigns ids to ordinary AND related creations in input
  // order. A matched update has its own target and must have a write receipt.
  let index = 0
  const edits: Choice[] = []
  for (const { task, action, matchedTaskId, withinBatchIndex } of reviewed) {
    if (action === 'skip' || action === 'resolve') continue
    const target = action === 'update' && matchedTaskId
    const taskId = target || ids[index++]
    const initial = manual.get(task)
    // fromAI describes a match hint, not who edited this field. Require a
    // real human delta and its live value even when such a hint was present.
    if (!taskId || (target && !undoId) || !initial || initial.epoch !== localEpoch() ||
      task.needsAnswer || task.recurrence || task.shared || withinBatchIndex != null) continue
    const edit: Choice = { taskId }
    if (task.durationMinutes && task.durationMinutes !== initial.duration) edit.duration = task.durationMinutes
    const fireAt = resolveCaptureReminder(task).ms
    if (fireAt && fireAt !== initial.reminder) edit.fireAt = fireAt
    if (edit.duration || edit.fireAt) edits.push(edit)
    manual.delete(task)
  }
  if (index === ids.length) await learnSavedEdits(edits, undoId ?? undefined)
}
