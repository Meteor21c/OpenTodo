// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaptureTask } from '../../meteor/parse'
import { db, getMeta, useDatabase } from '../../lib/db'
import { publishEncryption } from '../../lib/e2ee'
import { learningActivity } from '../../lib/meteorActivity'
import { applyCapturePlan } from '../../lib/meteorCapture'
import {
  dismissLearningSuggestion, learnSavedDrafts, learnSavedEdits, markLearningEdit,
  setLearningEnabled, useLearningEnabled, useLearningSuggestions, type LearningSuggestion,
} from '../../lib/meteorLearning'
import type { ReviewedDraft } from '../../lib/meteorMatch'
import { deleteScheduleMemory, saveScheduleMemory } from '../../lib/meteorMemory'
import { DEFAULT_METEOR_PREFS } from '../../lib/meteorPrefs'
import { createProject, createTask, resetDeviceId, updateTask } from '../../lib/ops'
import { addReminder, deleteReminder } from '../../lib/reminders'
import { setCurrentUserId } from '../../lib/sharing'
import { undoBatch } from '../../lib/undo'
import { ALL_WORKSPACES, switchTo } from '../../lib/workspaces'
import { render, waitFor } from '../../ui/test-utils'
import { buildTaskDetailDraft, commitTaskDetailDraft } from './meteorTaskDraft'

let seq = 0
const zone = 'Asia/Shanghai'
const due = { date: '2027-04-10', time: '14:00', tz: zone }
const date = (day: number) => vi.setSystemTime(new Date(Date.UTC(2027, 0, day, 8)))
const evidence = async () => (await getMeta<{ rows: unknown[] }>('meteor.learning.v1.me', { rows: [] })).rows

beforeEach(async () => {
  useDatabase('learning-' + ++seq)
  resetDeviceId()
  date(1)
  await setCurrentUserId('me')
})
afterEach(() => { vi.useRealTimers(); publishEncryption({ enabled: false }) })

async function watch() {
  let enabled = false
  let list: LearningSuggestion[] = []
  function Probe() {
    enabled = useLearningEnabled()
    list = useLearningSuggestions()
    return null
  }
  const view = await render(<Probe />)
  await waitFor(() => enabled, 'learning available')
  return { ...view, enabled: () => enabled, list: () => list }
}

async function saveDetail(taskId: string, duration?: number, reminder?: string) {
  const task = (await db.tasks.get(taskId))!
  const reminderRows = await db.reminders.where('task_id').equals(taskId).toArray()
  const baseline = buildTaskDetailDraft(task, reminderRows, DEFAULT_METEOR_PREFS, zone)
  const draft = { ...baseline, estimateMinutes: duration ?? baseline.estimateMinutes }
  if (reminder) draft.reminders = [{
    ...baseline.reminders[0], key: 'manual', kind: 'absolute', civil: due.date + 'T' + reminder, urgent: false, scope: 'sync',
  }]
  await commitTaskDetailDraft({
    task, draft, reminderRows, baseline, prefs: DEFAULT_METEOR_PREFS, zone, projects: [], toggleComplete: vi.fn(),
  })
  await evidence() // wait for the optional background transaction
}

async function sample(day: number, minutes = 45, title = '备课 · 非公开说明') {
  date(day)
  const id = await createTask({ title, due, estimate_minutes: 30 })
  await saveDetail(id, minutes)
  return id
}

describe('local schedule learning', () => {
  it('recognizes only conservative activity names and never returns a free-text title', () => {
    expect(learningActivity('备课 · 数学')).toBe('备课')
    expect(learningActivity('周二例会')).toBe('会议')
    expect(learningActivity('晨跑 5 公里')).toBe('运动')
    expect(learningActivity('上课以后去健身')).toBe('')
    expect(learningActivity('整理会议记录')).toBe('')
    expect(learningActivity('第三人的详细地址')).toBe('')
  })

  it('requires 3 supporting edit dates, 75% agreement and independent tasks. Undo invalidates the exact field', async () => {
    await sample(1)
    await sample(1)
    await sample(2)
    await sample(2, 80)
    const view = await watch()
    expect(view.list()).toEqual([])
    await act(async () => { await sample(3, 46) })
    await waitFor(() => view.list().length === 1, 'three dates agree')
    expect(view.list()[0]).toMatchObject({ kind: 'duration', activity: '备课', minutes: 45, matches: 4, total: 5 })
    expect(JSON.stringify(await evidence())).not.toContain('非公开说明')
    const undo = (await db.assistantUndo.orderBy('created_at').last())!
    await act(async () => { await undoBatch(undo.id) })
    await waitFor(() => !view.list().length, 'undone estimate withdrawn')
    await waitFor(async () => (await evidence()).length === 4, 'undone evidence purged')
  })

  it('counts a repeatedly corrected task only once and dismisses until three new days', async () => {
    const one = await sample(1)
    for (let day = 2; day <= 4; day++) {
      date(day)
      await saveDetail(one, 44 + day)
    }
    expect(await evidence()).toHaveLength(1)
    await sample(5)
    await sample(6)
    const view = await watch()
    await waitFor(() => view.list().length === 1)
    await act(async () => { dismissLearningSuggestion(view.list()[0]) })
    await waitFor(async () => !(await evidence()).length)
    await waitFor(() => !view.list().length)
    await act(async () => { await sample(7); await sample(8) })
    expect(await evidence()).toHaveLength(2)
    expect(view.list()).toEqual([])
    await act(async () => { await sample(9) })
    await waitFor(() => !!view.list().length)
    await act(async () => { setLearningEnabled(false) })
    await waitFor(() => !view.enabled() && !view.list().length)
    await act(async () => { await sample(10) })
    expect(await evidence()).toHaveLength(0)
    await act(async () => { setLearningEnabled(true) })
    await waitFor(() => view.enabled())
    expect(view.list()).toEqual([])
  })

  it('learns an explicitly adjusted reminder, excludes defaults and removes deleted evidence', async () => {
    const ids: string[] = []
    for (let day = 1; day <= 4; day++) {
      date(day)
      const id = await createTask({ title: '上课', due })
      await saveDetail(id, undefined, day === 1 ? '14:00' : '13:45')
      ids.push(id)
    }
    expect(await evidence()).toHaveLength(3)
    const view = await watch()
    await waitFor(() => view.list().length === 1)
    expect(view.list()[0]).toMatchObject({ kind: 'reminder', activity: '上课', minutes: 15, matches: 3, total: 3 })
    const row = (await db.reminders.where('task_id').equals(ids[3]).first())!
    await act(async () => { await deleteReminder(row.id) })
    await waitFor(() => view.list().length === 0)
  })

  it('rejects shared projects, encrypted accounts, recurring tasks, ambiguous and device-only reminders', async () => {
    const project = await createProject({ name: '多人项目' })
    await db.memberships.put({ projectId: project, role: 'owner', ownerId: 'me', members: [] })
    const shared = await createTask({ title: '例会', project_id: project, due, estimate_minutes: 45 })
    const recurring = await createTask({ title: '自习', due, recurrence: 'every monday', estimate_minutes: 45 })
    const local = await createTask({ title: '运动', due, estimate_minutes: 45 })
    await addReminder(local, { kind: 'relative', offset_minutes: -10, only_device: 'phone' })
    await learnSavedEdits([{ taskId: shared, duration: 45 }, { taskId: recurring, duration: 45 }, { taskId: local, lead: 10 }])
    await addReminder(local, { kind: 'relative', offset_minutes: -15 })
    await learnSavedEdits([{ taskId: local, lead: 15 }])
    publishEncryption({ enabled: true })
    await learnSavedEdits([{ taskId: local, duration: 45 }])
    expect(await evidence()).toHaveLength(0)
  })

  it('distinguishes synced plaintext wire annotations from encrypted and unreadable fields', async () => {
    for (const wire of ['p', 'c', 'x'] as const) {
      const id = await createTask({ title: '会议', due })
      const row = (await db.tasks.get(id))!
      const fixture = { ...row, _e2ee: { wire: { title: wire } } }
      await db.tasks.put(fixture)
      await saveDetail(id, 45)
    }
    expect(await evidence()).toHaveLength(1)
  })

  it('learns only manually corrected, confirmed capture objects and never writes a learning operation', async () => {
    const base: CaptureTask = {
      title: '每周阅读', project: '', notes: '私人笔记', due: due.date + 'T14:00', zone,
      reminderMinutes: 30, durationMinutes: 20, urgent: false,
    }
    const draft = (task: CaptureTask): ReviewedDraft => ({
      id: 'review', task, action: 'create', relation: 'new', reason: '', noteMode: 'append', candidates: [], diffs: [],
    })
    const untouched = [draft(base)]
    const result = await applyCapturePlan(untouched)
    await learnSavedDrafts(untouched, result.ids, result.undoId)
    const edited = { ...base, durationMinutes: 45, reminderMinutes: null, reminderAt: due.date + 'T13:45' }
    markLearningEdit(base, edited)
    expect(await evidence()).toEqual([])
    const reviewed = [{ ...draft(edited), fromAI: true }]
    const saved = await applyCapturePlan(reviewed)
    const count = await db.outbox.count()
    await learnSavedDrafts(reviewed, saved.ids, saved.undoId)
    expect(await db.outbox.count()).toBe(count)
    expect(await evidence()).toHaveLength(2)
    expect(JSON.stringify(await evidence())).not.toContain('私人笔记')
    const reverted = { ...base }
    markLearningEdit(base, edited)
    markLearningEdit(edited, reverted)
    const another = [draft(reverted)]
    await learnSavedDrafts(another, (await applyCapturePlan(another)).ids)
    expect(await evidence()).toHaveLength(2)
    await undoBatch(saved.undoId!)
    const view = await watch()
    await waitFor(async () => !(await evidence()).length)
    expect(view.list()).toEqual([])
  })

  it('preserves mixed-batch ids and never counts an unchanged reminder converted to an absolute time', async () => {
    const base: CaptureTask = {
      title: '运动', project: '', notes: '', due: due.date + 'T14:00', zone, reminderMinutes: 30, durationMinutes: 20, urgent: false,
    }
    const draft = (task: CaptureTask): ReviewedDraft => ({
      id: 'review', task, action: 'create', relation: 'new', reason: '', noteMode: 'append', candidates: [], diffs: [],
    })
    const edited = { ...base, durationMinutes: 45, reminderMinutes: null, reminderAt: due.date + 'T13:30' }
    markLearningEdit(base, edited)
    const reviewed: ReviewedDraft[] = [
      { ...draft({ ...base, title: '写作' }), action: 'related' }, { ...draft(edited), fromAI: true },
    ]
    const saved = await applyCapturePlan(reviewed)
    await learnSavedDrafts(reviewed, saved.ids, saved.undoId)
    expect(await evidence()).toMatchObject([{ kind: 'duration', taskId: saved.ids[1], minutes: 45 }])

    const update = { ...base, durationMinutes: 50, reminderMinutes: null }
    markLearningEdit(base, update)
    const updating: ReviewedDraft[] = [{ ...draft(update), fromAI: true, action: 'update', matchedTaskId: saved.ids[1] }]
    const changed = await applyCapturePlan(updating)
    await learnSavedDrafts(updating, changed.ids, changed.undoId)
    expect(await evidence()).toMatchObject([{ kind: 'duration', taskId: saved.ids[1], minutes: 50 }])
    const noOp = { ...base, durationMinutes: 50, notes: '仅修改备注' }
    date(2)
    markLearningEdit(base, noOp)
    const unchanged: ReviewedDraft[] = [{ ...draft(noOp), action: 'update', matchedTaskId: saved.ids[1] }]
    const notes = await applyCapturePlan(unchanged)
    const before = await evidence()
    await learnSavedDrafts(unchanged, notes.ids, notes.undoId)
    expect(await evidence()).toEqual(before)
  })

  it('revalidates account, workspace and project visibility rather than carrying evidence into another context', async () => {
    for (const id of ['home', 'other']) await db.workspaces.put({
      id, name: id, icon: '', color: '', default: id === 'home', role: 'owner', ownerId: 'me',
    })
    const ids = [await sample(1), await sample(2), await sample(3)]
    const view = await watch()
    await waitFor(() => view.list().length === 1)
    for (const id of ['other', ALL_WORKSPACES]) {
      await act(async () => { await switchTo(id) })
      await waitFor(() => !view.list().length)
    }
    await act(async () => { await switchTo('home') })
    await waitFor(() => view.list().length === 1)
    await act(async () => { await setCurrentUserId('other-person') })
    await waitFor(() => !view.list().length)
    await act(async () => { await setCurrentUserId('me') })
    await waitFor(() => view.list().length === 1)
    await act(async () => { await updateTask(ids[0], { title: '会议' }) })
    await waitFor(() => !view.list().length)
  })

  it('rejects a split decision and expires evidence beyond six weeks', async () => {
    await sample(1)
    await sample(2)
    await sample(3)
    await sample(4, 90)
    await sample(5, 90)
    const view = await watch()
    expect(view.list()).toEqual([])
    await act(async () => { await sample(50) })
    await waitFor(async () => (await evidence()).length === 1)
    expect(view.list()).toEqual([])
  })

  it('accepts exactly 75% and purges local evidence when a synced suppression arrives', async () => {
    await sample(1)
    await sample(2)
    await sample(3)
    await sample(4, 90)
    const view = await watch()
    await waitFor(() => view.list().length === 1)
    expect(view.list()[0]).toMatchObject({ minutes: 45, matches: 3, total: 4 })
    let id = ''
    await act(async () => {
      id = await saveScheduleMemory({ kind: 'duration', activity: '备课', paused: true, share: false, source: 'blocked' })
    })
    await waitFor(async () => !(await evidence()).length && !view.list().length)
    await act(async () => { await sample(5); await sample(6); await sample(7) })
    expect(await evidence()).toEqual([])
    await act(async () => { await deleteScheduleMemory(id) })
    expect(view.list()).toEqual([])
  })

  it('does not propose a preference after 30 days without supporting edits', async () => {
    await sample(1)
    await sample(2)
    await sample(3)
    date(34)
    const view = await watch()
    expect(view.list()).toEqual([])
  })
})
