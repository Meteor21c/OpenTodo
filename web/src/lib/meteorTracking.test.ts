import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, useDatabase } from './db'
import { readScheduleLink } from './meteorLinks'
import {
  DEFAULT_METEOR_PREFS,
  readMeteorPrefs,
  serializeMeteorPrefs,
  writeMeteorPrefs,
} from './meteorPrefs'
import {
  computeTrackingItems,
  confirmWaitingReply,
  countDueDeferrals,
  createFollowUpTask,
  markTaskWaiting,
  snoozeTrackingAlert,
} from './meteorTracking'
import { createTask, resetDeviceId } from './ops'
import type { Task } from './types'
import { undoBatch } from './undo'
import { USER_PREFS_ID } from './userPrefs'
import { parseCapture } from '../meteor/parse'

const ZONE = 'Asia/Shanghai'

function makeTask(id: string, title: string, extra: Partial<Task> = {}): Task {
  return {
    id,
    title,
    description: '',
    project_id: null,
    parent_id: null,
    priority: 4,
    due: null,
    labels: [],
    position: 0,
    created_at: 1,
    completed_at: null,
    deleted_at: null,
    estimate_minutes: null,
    recurrence: null,
    series_id: null,
    assignee_id: null,
    section_id: null,
    ical_extra: null,
    blocked_by: [],
    schedule_link: '',
    waiting_for: '',
    _clock: {},
    ...extra,
  }
}

let seq = 0
beforeEach(() => {
  useDatabase('meteor-tracking-' + Date.now() + '-' + seq++)
  resetDeviceId()
})

describe('meteorTracking & meteorPrefs', () => {
  it('derives forward due-date deferral counts from local activity rows', () => {
    const now = Date.UTC(2026, 11, 18, 12, 0)
    const since = now - 60 * 86_400_000
    const counts = countDueDeferrals(
      [
        { entity: 'task', entityId: 't1', field: 'due', from: { date: '2026-12-10' }, value: { date: '2026-12-12' }, ts: now - 1000 },
        { entity: 'task', entityId: 't1', field: 'due', from: { date: '2026-12-12' }, value: { date: '2026-12-15' }, ts: now - 500 },
        { entity: 'task', entityId: 't1', field: 'due', from: { date: '2026-12-15' }, value: { date: '2026-12-18' }, ts: now - 100 },
        // Pulling earlier is NOT a deferral.
        { entity: 'task', entityId: 't2', field: 'due', from: { date: '2026-12-20' }, value: { date: '2026-12-19' }, ts: now - 100 },
        // Old deferral outside window is ignored.
        { entity: 'task', entityId: 't2', field: 'due', from: { date: '2026-09-01' }, value: { date: '2026-09-05' }, ts: since - 1000 },
        // Non-due field is ignored.
        { entity: 'task', entityId: 't2', field: 'title', from: 'a', value: 'b', ts: now - 100 },
      ],
      since,
    )
    expect(counts.get('t1')).toBe(3)
    expect(counts.get('t2')).toBeUndefined()
  })

  it('consolidates multiple risks per task into one card and respects mute signatures until state changes', () => {
    const now = Date.UTC(2026, 11, 18, 10, 0)
    const today = '2026-12-18'
    const doneBlocker = makeTask('b1', '完成初稿', { completed_at: now - 3600_000 })
    const unblockedTask = makeTask('t-unb', '发给导师审阅', { blocked_by: ['b1'] })
    const multiRisk = makeTask('t-multi', '提交结题报销', {
      deadline: '2026-12-20',
      waiting_for: '财务签字',
    })
    const quiet = makeTask('t-ok', '普通日程', { due: { date: '2026-12-25' } })

    const deferrals = new Map<string, number>([['t-multi', 3]])
    const items = computeTrackingItems({
      tasks: [unblockedTask, multiRisk, quiet],
      allTasks: [doneBlocker, unblockedTask, multiRisk, quiet],
      memberships: new Map(),
      deferrals,
      prefs: DEFAULT_METEOR_PREFS,
      today,
      now,
      zone: ZONE,
    })

    // Quiet task is NOT surfaced; multiRisk gets ONE consolidated card covering deadline_risk + waiting + repeated_deferral.
    expect(items.map(i => i.task.id)).toEqual(['t-multi', 't-unb'])
    expect(items[0].primary).toBe('deadline_risk')
    expect(items[0].kinds).toEqual(['deadline_risk', 'waiting', 'repeated_deferral'])
    expect(items[1].primary).toBe('unblocked')

    // Mute multiRisk with its current signature -> hidden on same day while unchanged.
    const mutedPrefs = {
      ...DEFAULT_METEOR_PREFS,
      muted: { 't-multi': { until: '2026-12-20', sig: items[0].sig } },
    }
    const afterMute = computeTrackingItems({
      tasks: [unblockedTask, multiRisk, quiet],
      allTasks: [doneBlocker, unblockedTask, multiRisk, quiet],
      memberships: new Map(),
      deferrals,
      prefs: mutedPrefs,
      today,
      now,
      zone: ZONE,
    })
    expect(afterMute.map(i => i.task.id)).toEqual(['t-unb'])

    // State changes (deferred a 4th time) -> immediately resurfaces even before mute expires!
    const resurfaced = computeTrackingItems({
      tasks: [unblockedTask, multiRisk, quiet],
      allTasks: [doneBlocker, unblockedTask, multiRisk, quiet],
      memberships: new Map(),
      deferrals: new Map([['t-multi', 4]]),
      prefs: mutedPrefs,
      today,
      now,
      zone: ZONE,
    })
    expect(resurfaced.map(i => i.task.id)).toEqual(['t-multi', 't-unb'])
  })

  it('executes undoable waiting confirmation, follow-up creation, and synced pref edits/deletions', async () => {
    const id = await createTask({ title: '论文定稿' })
    const task = (await db.tasks.get(id))!

    // Mark waiting -> confirm reply -> undo restores waiting!
    const marked = await markTaskWaiting(task, '导师批注')
    expect((await db.tasks.get(id))?.waiting_for).toBe('导师批注')
    expect(marked.undoId).toBeTruthy()

    const cleared = await confirmWaitingReply((await db.tasks.get(id))!)
    expect((await db.tasks.get(id))?.waiting_for).toBe('')
    await undoBatch(cleared.undoId!)
    expect((await db.tasks.get(id))?.waiting_for).toBe('导师批注')

    // Create linked follow-up task and undo deletes it.
    const follow = await createFollowUpTask((await db.tasks.get(id))!, '2026-12-18')
    const all = await db.tasks.toArray()
    const created = all.find(t => t.title === '跟进：论文定稿')
    expect(created).toBeTruthy()
    expect(readScheduleLink(created).related).toEqual([id])
    await undoBatch(follow.undoId!)
    expect((await db.tasks.get(created!.id))?.deleted_at).not.toBeNull()

    // Synced meteor_prefs: write, read, snooze, and delete category rule.
    await writeMeteorPrefs({
      weekendDefault: 'prev',
      deferThreshold: 4,
      deadlineLeadDays: 5,
      categoryRules: { 组会: '自定义科研组' },
      muted: {},
    })
    const row = await db.userPrefs.get(USER_PREFS_ID)
    const prefs = readMeteorPrefs(row)
    expect(prefs.weekendDefault).toBe('prev')
    expect(prefs.deferThreshold).toBe(4)
    expect(prefs.deadlineLeadDays).toBe(5)
    expect(prefs.categoryRules).toEqual({ 组会: '自定义科研组' })

    // parseCapture applies user-learned categoryRules ahead of built-in keywords.
    const parsed = await parseCapture({
      text: '明天下午三点开组会',
      projects: ['科研', '自定义科研组', '其他'],
      autoClassify: true,
      defaultMinutes: 10,
      defaultUrgent: false,
      useAI: false,
      zone: ZONE,
      categoryRules: prefs.categoryRules,
    })
    expect(parsed.tasks[0].project).toBe('自定义科研组')

    // Snooze writes mute entry, resetting to defaults serializes to empty string.
    await snoozeTrackingAlert(prefs, id, '2026-12-18', 'sig-1', 2)
    const afterSnooze = readMeteorPrefs(await db.userPrefs.get(USER_PREFS_ID))
    expect(afterSnooze.muted[id]).toEqual({ until: '2026-12-20', sig: 'sig-1' })
    expect(serializeMeteorPrefs(DEFAULT_METEOR_PREFS)).toBe('')
  })
})
