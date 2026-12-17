import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, setMeta, useDatabase } from './db'
import { currentScope, desktopTask, notificationAction, reviewedTasks } from './meteorDesktop'
import { reviewKey } from './meteorReview'
import { createTask, resetDeviceId } from './ops'
import { addReminder, setReminderUrgent } from './reminders'
import { readWorkspaceState } from './workspaces'

let counter = 0
beforeEach(async () => {
  useDatabase('desktop-' + Date.now() + '-' + counter++)
  resetDeviceId()
  await setMeta('userId', 'person')
})

describe('desktop review boundary', () => {
  const review = { ticket: 'a', destination: {}, zone: 'Asia/Shanghai', count: 1 }
  const item = { title: '整理书架', notes: '', project: '生活', due: '2027-05-01T13:00', reminderMinutes: 15, urgent: true }
  it('keeps the signed-in scope and rejects another account or workspace', async () => {
    const ws = await readWorkspaceState()
    expect(await currentScope(reviewKey('person', ws.current, ws.all))).toBe(true)
    expect(await currentScope(reviewKey('other', ws.current, ws.all))).toBe(false)
    expect(await currentScope(reviewKey('person', 'elsewhere'))).toBe(false)
  })
  it('does not accept a destination or timezone smuggled into a personal review', () => {
    const tampered = { ...item, projectId: 'private', shared: true, assigneeId: 'else', zone: 'UTC' }
    expect(reviewedTasks(review, [tampered])).toEqual([{ ...item, zone: review.zone }])
    expect(reviewedTasks({ ...review, destination: { projectId: 'chosen', shared: true } }, [tampered]))
      .toEqual([{ ...item, zone: review.zone, projectId: 'chosen', shared: true }])
    for (const invalid of [[], [item, item], [{ ...item, title: '' }], [{ ...item, due: '2026-02-31' }], [null]]) {
      expect(reviewedTasks(review, invalid)).toBeNull()
    }
  })
  it('permits a due ordinary fallback alert, and refuses future or already dismissed firings', async () => {
    const id = await createTask({ title: '定时提醒' })
    for (const delta of [60000, -1000]) {
      const fireAt = Date.now() + delta
      const reminder = await addReminder(id, { kind: 'absolute', fire_at: fireAt })
      const action = { action: 'dismiss', request: 'r', session: 's', id: reminder, fireAt } as const
      if (delta < 0) expect(await notificationAction(action)).toEqual({ handled: true })
      expect(await notificationAction(action)).toHaveProperty('error')
    }
  })
  it('snoozes only a matching live occurrence and never changes a later firing from a stale alert', async () => {
    const id = await createTask({ title: '例会' })
    const fireAt = Date.now() - 1000
    const reminder = await addReminder(id, { kind: 'absolute', fire_at: fireAt })
    await setReminderUrgent(reminder, true)
    const action = { action: 'snooze', request: 'r', session: 's', id: reminder, fireAt, minutes: 5 } as const
    expect(await desktopTask(id, true)).toBeTruthy()
    expect(await notificationAction({ ...action, minutes: 99 })).toHaveProperty('error')
    expect(await notificationAction(action)).toEqual({ handled: true })
    const after = (await db.reminders.get(reminder))!
    expect(after.fire_at).toBeGreaterThanOrEqual(fireAt + 300000)
    expect(await notificationAction({ ...action, action: 'dismiss' })).toHaveProperty('error')
    expect((await db.reminders.get(reminder))?.dismissed_at).toBeNull()
  })
})
