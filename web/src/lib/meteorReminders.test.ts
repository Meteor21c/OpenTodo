// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import type { CaptureTask } from '../meteor/parse'
import { db, setMeta, useDatabase } from './db'
import { captureError, saveCapture } from './meteorCapture'
import { readMeteorPrefs, writeMeteorPrefs } from './meteorPrefs'
import { META_ACCEPT_URGENT, shouldDeliverReminderOnDevice } from './meteorReminderFilter'
import {
  createUrgentPush,
  defaultCaptureReminderAt,
  dismissReminderGuide,
  findArrivedUrgentReminders,
  findPendingCollabPushes,
  markPushesHandled,
  markUrgentSeen,
  needsReminderGuide,
  parseAbsoluteReminderAt,
  readHandledPushes,
  readUrgentPush,
  removeDeviceRecord,
  renameDeviceRecord,
  setDeviceAcceptUrgent,
  syncCurrentDeviceRecord,
} from './meteorReminders'
import { reviewKey } from './meteorReview'
import { createProject, createTask, getDeviceId, mutate, resetDeviceId } from './ops'
import { addReminder } from './reminders'
import { dueReminders } from './reminderWatcher'
import { shellReminders } from './shellPublish'
import type { Reminder, Task } from './types'
import { USER_PREFS_ID } from './userPrefs'

let seq = 0
beforeEach(() => {
  localStorage.clear()
  useDatabase('meteor-rem-' + Date.now() + '-' + seq++)
  resetDeviceId()
})

describe('meteorReminders core logic', () => {
  it('defaults undated manual reminder time to current time + 1 hour including midnight wrap', () => {
    const midday = Date.parse('2030-12-21T05:25:00Z') // 13:25 Asia/Shanghai
    expect(defaultCaptureReminderAt(midday, 'Asia/Shanghai')).toBe('2030-12-21T14:25')

    const late = Date.parse('2030-12-21T15:35:00Z') // 23:35 Asia/Shanghai
    expect(defaultCaptureReminderAt(late, 'Asia/Shanghai')).toBe('2030-12-22T00:35')
  })

  it('enforces only_device and default-off per-device urgent opt-in while keeping ordinary notifications multi-device', () => {
    const policyOff = { deviceId: 'dev-a', acceptUrgent: false, enforceUrgentOptIn: true }
    const policyOn = { deviceId: 'dev-a', acceptUrgent: true, enforceUrgentOptIn: true }

    const ordinary: Pick<Reminder, 'urgent' | 'only_device'> = { urgent: false, only_device: '' }
    const ordinaryLocalOther: Pick<Reminder, 'urgent' | 'only_device'> = { urgent: false, only_device: 'dev-b' }
    const ordinaryLocalHere: Pick<Reminder, 'urgent' | 'only_device'> = { urgent: false, only_device: 'dev-a' }
    const urgentSynced: Pick<Reminder, 'urgent' | 'only_device'> = { urgent: true, only_device: '' }
    const urgentLocalHere: Pick<Reminder, 'urgent' | 'only_device'> = { urgent: true, only_device: 'dev-a' }
    const urgentLocalOther: Pick<Reminder, 'urgent' | 'only_device'> = { urgent: true, only_device: 'dev-b' }

    expect(shouldDeliverReminderOnDevice(ordinary, policyOff)).toBe(true)
    expect(shouldDeliverReminderOnDevice(ordinaryLocalOther, policyOff)).toBe(false)
    expect(shouldDeliverReminderOnDevice(ordinaryLocalHere, policyOff)).toBe(true)
    expect(shouldDeliverReminderOnDevice(urgentSynced, policyOff)).toBe(false)
    expect(shouldDeliverReminderOnDevice(urgentLocalHere, policyOff)).toBe(true)
    expect(shouldDeliverReminderOnDevice(urgentLocalOther, policyOn)).toBe(false)
    expect(shouldDeliverReminderOnDevice(urgentSynced, policyOn)).toBe(true)
  })

  it('filters shellReminders and dueReminders by device policy', () => {
    const now = Date.parse('2030-12-21T08:00:00Z')
    const task = {
      id: 't1', title: '开会', description: '', project_id: null, parent_id: null, priority: 4, due: null, labels: [],
      position: 0, created_at: now - 10_000, completed_at: null, deleted_at: null, estimate_minutes: null,
      recurrence: null, series_id: null, assignee_id: null, section_id: null, ical_extra: null, _clock: {},
    } as Task
    const mkRem = (id: string, fire_at: number, urgent: boolean, only_device = ''): Reminder => ({
      id, task_id: 't1', kind: 'absolute', offset_minutes: null, fire_at, delivered_at: null,
      dismissed_at: null, created_at: now - 5_000, deleted_at: null, urgent, only_device, _clock: {},
    })

    const policyOff = { deviceId: 'dev-a', acceptUrgent: false, enforceUrgentOptIn: true }
    const upcoming = [
      mkRem('r-ord', now + 60_000, false),
      mkRem('r-urg-sync', now + 120_000, true),
      mkRem('r-urg-local', now + 180_000, true, 'dev-a'),
      mkRem('r-other', now + 240_000, false, 'dev-b'),
    ]
    const scheduled = shellReminders(upcoming, [task], now, { titles: true, encrypted: false, policy: policyOff })
    expect(scheduled.map((r) => r.id)).toEqual(['r-ord', 'r-urg-local'])

    const past = [
      mkRem('d-ord', now - 10_000, false),
      mkRem('d-urg-sync', now - 5_000, true),
      mkRem('d-other', now - 2_000, false, 'dev-b'),
    ]
    const due = dueReminders(past, new Map([['t1', task]]), now, {}, new Map(), '', policyOff)
    expect(due.map((d) => d.reminder.id)).toEqual(['d-ord'])
  })

  it('saves undated capture drafts with absolute reminderAt, local only_device and shared collabUrgentPush', async () => {
    await db.meta.put({ key: 'userId', value: 'u1' })
    const projectId = await createProject({ name: '研发组' })
    await db.memberships.put({
      projectId,
      role: 'owner',
      ownerId: 'u1',
      members: [{ userId: 'u2', name: '小王', email: 'wang@example.com', role: 'editor' }],
    })
    const draft: CaptureTask = {
      title: '准备评审材料',
      notes: '',
      project: '工作',
      due: '',
      zone: 'Asia/Shanghai',
      projectId,
      shared: true,
      reminderMinutes: null,
      reminderAt: '2030-12-21T15:30',
      reminderScope: 'device',
      collabUrgentPush: true,
      urgent: true,
    }
    expect(captureError(draft)).toBe('')
    const added = await saveCapture([draft], reviewKey('u1', ''))
    const savedTask = await db.tasks.get(added.ids[0])
    expect(savedTask?.due).toBeNull()
    const push = readUrgentPush(savedTask)
    expect(push).toMatchObject({ by: 'u1' })

    const deviceId = await getDeviceId()
    const rem = await db.reminders.where('task_id').equals(added.ids[0]).first()
    expect(rem).toMatchObject({
      kind: 'absolute',
      fire_at: parseAbsoluteReminderAt('2030-12-21T15:30', 'Asia/Shanghai'),
      urgent: true,
      only_device: deviceId,
    })
  })

  it('registers, renames, toggles urgent opt-in (default off, web blocked) and removes devices in meteor_prefs', async () => {
    await db.meta.put({ key: 'userId', value: 'u1' })
    const did = await getDeviceId()
    const initial = await syncCurrentDeviceRecord('u1', '2.2.2', 1000, 'mac')
    expect(initial).toMatchObject({ id: did, platform: 'mac', name: 'Mac 桌面端', acceptUrgent: false, appVersion: '2.2.2' })

    const webAttempt = await setDeviceAcceptUrgent('u1', true, { platform: 'web', appVersion: '2.2.2', now: 2000 })
    expect(webAttempt).toBe(false)

    const macOn = await setDeviceAcceptUrgent('u1', true, { platform: 'mac', appVersion: '2.2.2', now: 3000 })
    expect(macOn).toBe(true)
    expect((await db.meta.get(META_ACCEPT_URGENT))?.value).toBe(true)

    await renameDeviceRecord(did, '主力 MacBook')
    const afterRename = readMeteorPrefs(await db.userPrefs.get(USER_PREFS_ID))
    expect(afterRename.devices[did]?.name).toBe('主力 MacBook')
    expect(afterRename.devices[did]?.customName).toBe(true)

    // Add a second device and remove it cleanly.
    await writeMeteorPrefs({
      ...afterRename,
      devices: {
        ...afterRename.devices,
        'phone-2': { id: 'phone-2', platform: 'ios', name: '我的 iPhone', acceptUrgent: true, appVersion: '2.2.2', lastSyncedAt: 2500 },
      },
    })
    await removeDeviceRecord('phone-2')
    const afterRemove = readMeteorPrefs(await db.userPrefs.get(USER_PREFS_ID))
    expect(afterRemove.devices['phone-2']).toBeUndefined()
    expect(afterRemove.devices[did]?.name).toBe('主力 MacBook')
  })

  it('tracks first-time mode guide independently for normal and urgent per device', () => {
    expect(needsReminderGuide('u1', 'normal')).toBe(true)
    expect(needsReminderGuide('u1', 'urgent')).toBe(true)

    dismissReminderGuide('u1', 'urgent', false)
    expect(needsReminderGuide('u1', 'urgent')).toBe(true)

    dismissReminderGuide('u1', 'urgent', true)
    expect(needsReminderGuide('u1', 'urgent')).toBe(false)
    expect(needsReminderGuide('u1', 'normal')).toBe(true)
  })

  it('detects arrived synced urgent reminders from other devices and excludes local or seen ones', () => {
    const now = Date.parse('2030-12-21T08:00:00Z')
    const task = {
      id: 't1', title: '赶高铁', description: '', project_id: null, parent_id: null, priority: 4, due: null, labels: [],
      position: 0, created_at: now - 10_000, completed_at: null, deleted_at: null, estimate_minutes: null,
      recurrence: null, series_id: null, assignee_id: null, section_id: null, ical_extra: null, _clock: {},
    } as Task
    const remoteUrgent: Reminder = {
      id: 'r-remote', task_id: 't1', kind: 'absolute', offset_minutes: null, fire_at: now + 3_600_000,
      delivered_at: null, dismissed_at: null, created_at: now - 5_000, deleted_at: null, urgent: true, only_device: '',
      _clock: { created_at: { ts: 1, device: 'dev-pc' }, urgent: { ts: 1, device: 'dev-pc' } },
    }
    const localUrgent: Reminder = {
      ...remoteUrgent, id: 'r-local',
      _clock: { created_at: { ts: 1, device: 'dev-phone' }, urgent: { ts: 1, device: 'dev-phone' } },
    }

    const arrived = findArrivedUrgentReminders({
      reminders: [remoteUrgent, localUrgent],
      tasks: [task],
      projects: [],
      userId: 'u1',
      currentDeviceId: 'dev-phone',
      acceptUrgent: true,
      now,
    })
    expect(arrived.map((a) => a.reminderId)).toEqual(['r-remote'])

    markUrgentSeen('u1', [{ id: 'r-remote', fireAt: now + 3_600_000 }])
    expect(findArrivedUrgentReminders({
      reminders: [remoteUrgent],
      tasks: [task],
      projects: [],
      userId: 'u1',
      currentDeviceId: 'dev-phone',
      acceptUrgent: true,
      now,
    })).toEqual([])
  })

  it('collects collaborative urgent pushes, respects ignore/defer, and keeps personal alarms when reverted to ordinary', async () => {
    await db.meta.put({ key: 'userId', value: 'u2' })
    const now = Date.parse('2030-12-21T05:00:00Z') // 13:00 Asia/Shanghai
    const p1 = await createProject({ name: '课题组' })
    const tDated = await createTask({ title: '周会汇报', project_id: p1, due: { date: '2030-12-22', time: '15:00', tz: 'Asia/Shanghai' } })
    const tUndated = await createTask({ title: '提交预算表', project_id: p1 })
    const tMine = await createTask({ title: '我自己推的', project_id: p1 })

    const push1 = createUrgentPush('u1', now - 1000)
    const push2 = createUrgentPush('u1', now - 500)
    const pushMine = createUrgentPush('u2', now - 200)
    await mutate('task', tDated, { urgent_push: push1 })
    await mutate('task', tUndated, { urgent_push: push2 })
    await mutate('task', tMine, { urgent_push: pushMine })

    const memberships = new Map([
      [p1, { projectId: p1, role: 'editor' as const, ownerId: 'u1', members: [{ userId: 'u1', name: '张老师', email: 'zhang@example.com', role: 'owner' as const }] }],
    ])
    const allTasks = await db.tasks.toArray()
    const allProjects = await db.projects.toArray()

    const pending = findPendingCollabPushes({
      tasks: allTasks, projects: allProjects, memberships, userId: 'u2',
      handled: readHandledPushes('u2'), sessionDeferred: new Set(), now, zone: 'Asia/Shanghai',
    })
    expect(pending).toHaveLength(2)
    const datedRow = pending.find((p) => p.taskId === tDated)!
    const undatedRow = pending.find((p) => p.taskId === tUndated)!
    expect(datedRow.defaultAlarmAt).toBe('2030-12-22T15:00')
    expect(datedRow.senderName).toBe('张老师')
    expect(undatedRow.defaultAlarmAt).toBe('2030-12-21T14:00')
    expect(undatedRow.hasTaskTime).toBe(false)

    // Collaborator accepts datedRow and creates personal urgent reminder; editor later reverts urgent_push to ordinary.
    const remId = await addReminder(tDated, { kind: 'absolute', fire_at: parseAbsoluteReminderAt(datedRow.defaultAlarmAt, 'Asia/Shanghai')!, urgent: true })
    await mutate('task', tDated, { urgent_push: '' })
    expect(await db.reminders.get(remId)).toMatchObject({ id: remId, urgent: true, deleted_at: null })

    // Permanent ignore hides undatedRow, while a brand-new push re-prompts.
    markPushesHandled('u2', [undatedRow.pushId], 'ignored')
    expect(findPendingCollabPushes({
      tasks: await db.tasks.toArray(), projects: allProjects, memberships, userId: 'u2',
      handled: readHandledPushes('u2'), sessionDeferred: new Set(), now, zone: 'Asia/Shanghai',
    })).toHaveLength(0)

    await setMeta(META_ACCEPT_URGENT, true)
    await mutate('task', tUndated, { urgent_push: createUrgentPush('u1', now + 1000) })
    expect(findPendingCollabPushes({
      tasks: await db.tasks.toArray(), projects: allProjects, memberships, userId: 'u2',
      handled: readHandledPushes('u2'), sessionDeferred: new Set(), now: now + 2000, zone: 'Asia/Shanghai',
    })).toHaveLength(1)
  })
})
